import {
  harnessesOf,
  HARNESS_LABEL,
  ConflictError,
  EventType,
  McpSignInOpens,
  McpSignInState,
  NotFoundError,
  type AccountId,
  type McpSignInChangedData,
  type McpSignInRowDto,
  type Provider,
  type McpSignInsDto,
  type StartMcpSignIn,
  type YourMcpServerKey,
  type SupportedAccountKind,
} from '@10db/contracts';
import { findAccountRow, listAccounts } from '@10db/db';
import type { Clock } from '../clock';
import {
  AccountLaunchError,
  claudeMcpSignInCommand,
  drivenBy10db,
  HARNESS_TRAITS,
  KeychainError,
  usesClaudeAiConnectors,
  type Launcher,
} from '../environment';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import type { YourMcpPlan } from '../session-setup';
import { harnessReadsServer } from './mcp-server-visibility';
import {
  McpAuthState,
  McpSignInError,
  type AgentAdapter,
  type McpSignIn,
  type YourSessionServer,
} from '../sessions';

/** Where a harness's sign-in to a server opens, as the sign-ins DTO says it. */
export function signInOpensFor(
  mcpSignIn: (typeof HARNESS_TRAITS)[Provider]['mcpSignIn'],
): McpSignInOpens {
  switch (mcpSignIn) {
    case 'agent_terminal':
      return McpSignInOpens.Terminal;
    case 'driven_by_10db':
      return McpSignInOpens.App;
  }
}

/** How long one account's status read has to answer before its rows read as unknown. */
export const SIGN_IN_STATUS_MS = 15_000;
/** How long a status read is reused; a sign-in that ends drops it at once. */
export const SIGN_IN_STATUS_TTL_MS = 60_000;

const UNREADABLE = "Couldn't read whether it's signed in.";

/** A server of the builder's that may sign in with OAuth: remote, approved, and sending no Authorization header. */
export interface SignInCandidate {
  readonly key: YourMcpServerKey;
  readonly name: string;
  readonly url: string;
  readonly server: YourSessionServer;
}

/**
 * Whether a server's headers carry its own credential. Only that rules a sign-in out: other headers (Figma's
 * plugin bundle label) say nothing about how it signs in.
 */
function sendsAuthorization(headers: Readonly<Record<string, string>> | null): boolean {
  return (
    headers !== null && Object.keys(headers).some((name) => name.toLowerCase() === 'authorization')
  );
}

/**
 * The planned servers a sign-in can matter for: remote ones that send no Authorization header, from every plan
 * in order, each key once as its first plan has it. A server named like one already listed under another key is
 * left out, since an agent reports sign-in states by name.
 */
function signInCandidates(plans: readonly Pick<YourMcpPlan, 'remote'>[]): SignInCandidate[] {
  const candidates: SignInCandidate[] = [];
  for (const plan of plans) {
    for (const [name, remote] of Object.entries(plan.remote)) {
      if (sendsAuthorization(remote.headers)) continue;
      if (candidates.some((c) => c.key === remote.key || c.name === name)) continue;
      candidates.push({
        key: remote.key,
        name,
        url: remote.url,
        server: {
          connect: { type: remote.type, url: remote.url, headers: remote.headers },
          claudeName: remote.claudeName,
          claudeOAuth: remote.oauth,
          codex: remote.codex,
        },
      });
    }
  }
  return candidates;
}

/** A claude.ai connector account of the stored rows. */
function onClaudeAiConnectors(account: { readonly kind: SupportedAccountKind }): boolean {
  const harness = harnessesOf(account.kind)[0];
  return harness !== undefined && usesClaudeAiConnectors(harness, account.kind);
}

export interface McpSignIns {
  /** Each account whose harness 10db drives, with its state for every candidate its harness reads, and the terminal command of each own-folder plan account. */
  list(): Promise<McpSignInsDto>;
  /** Starts the sign-in, or opens its page again when one is under way; throws NotFoundError or ConflictError. */
  start(input: StartMcpSignIn): Promise<McpSignInsDto>;
  /** Cancels every sign-in under way, as the daemon shuts down. */
  stopAll(): Promise<void>;
}

type Read =
  | { readonly kind: 'read'; readonly states: Readonly<Record<string, McpAuthState>> }
  | { readonly kind: 'unreadable'; readonly message: string };

interface Slot {
  readonly accountId: AccountId;
  readonly key: YourMcpServerKey;
  state: typeof McpSignInState.SigningIn | typeof McpSignInState.Failed;
  message: string | null;
  handle: McpSignIn | null;
}

export function createMcpSignIns(deps: {
  readonly state: StateStore;
  readonly adapter: Pick<AgentAdapter, 'startMcpSignIn' | 'mcpAuthStatus'>;
  readonly launcher: Pick<Launcher, 'probe' | 'loginConfigDir'>;
  readonly clock: Clock;
  /** The builder's servers as a session on the app's switches, or on any project's override, would get them; the app's first. */
  readonly plans: () => readonly YourMcpPlan[];
  readonly logger: Pick<Logger, 'warn'>;
}): McpSignIns {
  const db = deps.state.db;
  /** Sign-ins under way or failed since this daemon started; never stored. */
  const slots = new Map<string, Slot>();
  const slotKey = (accountId: AccountId, key: YourMcpServerKey): string => `${accountId}:${key}`;
  /** A read is kept for the servers it asked about: a server approved since is asked again. */
  const cache = new Map<
    AccountId,
    { readonly at: number; readonly read: Read; readonly asked: string }
  >();
  const inFlight = new Map<AccountId, { readonly asked: string; readonly read: Promise<Read> }>();
  /** Bumped when an account's sign-in ends, so a read that began before it is neither kept nor shown. */
  const generation = new Map<AccountId, number>();
  const generationOf = (accountId: AccountId): number => generation.get(accountId) ?? 0;
  /** Sign-in starts that have not yet answered; shutdown waits for them. */
  const starting = new Set<Promise<unknown>>();
  /** Aborted as the daemon stops: a start that has not answered is given up, and no more reads begin. */
  const shutdown = new AbortController();

  const emit = (accountId: AccountId, key: YourMcpServerKey, state: McpSignInState): void => {
    const data: McpSignInChangedData = { accountId, key, state };
    deps.state.write((ctx) => {
      ctx.emit({
        type: EventType.McpSignInChanged,
        entityType: 'mcp_sign_in',
        entityId: accountId,
        data,
      });
    });
  };

  const readStatus = async (
    accountId: AccountId,
    candidates: readonly SignInCandidate[],
  ): Promise<Read> => {
    if (shutdown.signal.aborted) return { kind: 'unreadable', message: UNREADABLE };
    const row = findAccountRow(db, accountId);
    if (row === undefined) return { kind: 'unreadable', message: UNREADABLE };
    const harness = harnessesOf(row.kind)[0];
    if (harness === undefined) return { kind: 'unreadable', message: UNREADABLE };
    let env: Readonly<Record<string, string>>;
    try {
      env = deps.launcher.probe(row).env;
    } catch (error) {
      if (error instanceof KeychainError || error instanceof AccountLaunchError)
        return { kind: 'unreadable', message: error.message };
      throw error;
    }
    let timer: { cancel(): void } = { cancel: () => undefined };
    const deadline = new Promise<Read>((resolve) => {
      timer = deps.clock.setTimeout(() => {
        resolve({ kind: 'unreadable', message: UNREADABLE });
      }, SIGN_IN_STATUS_MS);
    });
    const read = deps.adapter
      .mcpAuthStatus({
        kind: row.kind,
        harness,
        env,
        servers: Object.fromEntries(candidates.map((c) => [c.name, c.server])),
      })
      .then(
        (states): Read => ({ kind: 'read', states }),
        (error: unknown): Read => {
          deps.logger.warn(
            { errName: error instanceof Error ? error.name : 'unknown', accountId },
            'an account’s mcp sign-in status could not be read',
          );
          // What the adapter said is not for the builder: Settings has one line for a read that failed.
          return { kind: 'unreadable', message: UNREADABLE };
        },
      );
    try {
      return await Promise.race([read, deadline]);
    } finally {
      timer.cancel();
    }
  };

  const statusOf = (
    accountId: AccountId,
    candidates: readonly SignInCandidate[],
  ): Promise<Read> => {
    const now = deps.clock.now().getTime();
    const asked = candidates.map((c) => `${c.name} ${c.url}`).join('\n');
    const cached = cache.get(accountId);
    if (cached?.asked === asked && now - cached.at < SIGN_IN_STATUS_TTL_MS)
      return Promise.resolve(cached.read);
    const running = inFlight.get(accountId);
    if (running?.asked === asked) return running.read;
    const began = generationOf(accountId);
    const started = readStatus(accountId, candidates)
      .then((read) => {
        // A failure is not kept, and neither is a read that began before a sign-in ended: it may show the
        // server signed out after it signed in.
        if (read.kind === 'read' && generationOf(accountId) === began)
          cache.set(accountId, { at: now, read, asked });
        return read;
      })
      .finally(() => {
        if (inFlight.get(accountId)?.read === started) inFlight.delete(accountId);
      });
    inFlight.set(accountId, { asked, read: started });
    return started;
  };

  const rowsFor = (
    account: { readonly id: AccountId; readonly label: string },
    candidates: readonly SignInCandidate[],
    read: Read,
  ): McpSignInRowDto[] =>
    candidates.flatMap((candidate): McpSignInRowDto[] => {
      const base = {
        accountId: account.id,
        accountLabel: account.label,
        key: candidate.key,
        name: candidate.name,
      };
      const slot = slots.get(slotKey(account.id, candidate.key));
      if (slot !== undefined) return [{ ...base, state: slot.state, message: slot.message }];
      if (read.kind === 'unreadable')
        return [{ ...base, state: McpSignInState.Unknown, message: read.message }];
      const state = read.states[candidate.name];
      if (state === McpAuthState.SignedIn)
        return [{ ...base, state: McpSignInState.SignedIn, message: null }];
      if (state === McpAuthState.NotSignedIn)
        return [{ ...base, state: McpSignInState.NotSignedIn, message: null }];
      // A server that doesn't sign in with OAuth has nothing to show.
      if (state === McpAuthState.NotOAuth) return [];
      return [{ ...base, state: McpSignInState.Unknown, message: UNREADABLE }];
    });

  const list = async (): Promise<McpSignInsDto> => {
    const candidates = signInCandidates(deps.plans());
    const accounts = listAccounts(db);
    if (candidates.length === 0)
      return { rows: [], terminal: [], candidates: [], ownClaudeCode: [] };
    // The login shell's own folder is the default account's, which signs in in the builder's Claude Code.
    const ownFolder = (configDir: string | null): boolean =>
      configDir === null || configDir === deps.launcher.loginConfigDir();
    // Accounts whose harness 10db signs in for, each with the candidates that harness can see.
    const driven = accounts.flatMap((account) => {
      const harness = harnessesOf(account.kind)[0];
      if (harness === undefined || !drivenBy10db(harness)) return [];
      return [
        { account, candidates: candidates.filter((c) => harnessReadsServer(harness, c.key)) },
      ];
    });
    // A sign-in can end while any account's read is out; that account is read again, or its row would read
    // as it did before. Nothing awaits between the last check and the rows.
    const taken = new Map<AccountId, { readonly began: number; readonly read: Read }>();
    let stale = driven;
    while (stale.length > 0) {
      await Promise.all(
        stale.map(async ({ account, candidates: seen }) => {
          const began = generationOf(account.id);
          taken.set(account.id, { began, read: await statusOf(account.id, seen) });
        }),
      );
      stale = driven.filter(
        ({ account }) => taken.get(account.id)?.began !== generationOf(account.id),
      );
    }
    return {
      rows: driven.flatMap(({ account, candidates: seen }) => {
        const read = taken.get(account.id)?.read;
        return read === undefined ? [] : rowsFor(account, seen, read);
      }),
      terminal: accounts.flatMap((account) =>
        onClaudeAiConnectors(account) && account.configDir !== null && !ownFolder(account.configDir)
          ? [
              {
                accountId: account.id,
                accountLabel: account.label,
                command: claudeMcpSignInCommand(account.configDir),
              },
            ]
          : [],
      ),
      candidates: candidates.map((candidate) => candidate.key),
      ownClaudeCode: accounts.flatMap((account) =>
        onClaudeAiConnectors(account) && ownFolder(account.configDir)
          ? [{ accountId: account.id, accountLabel: account.label }]
          : [],
      ),
    };
  };

  /** A sign-in ended: it is signed in, or the slot keeps why not until the builder tries again. */
  const ended = (
    accountId: AccountId,
    key: YourMcpServerKey,
    slot: Slot,
    outcome: { readonly ok: true } | { readonly ok: false; readonly message: string },
  ): void => {
    const id = slotKey(accountId, key);
    // A slot stopped or replaced meanwhile has said its piece.
    if (slots.get(id) !== slot) return;
    cache.delete(accountId);
    inFlight.delete(accountId);
    generation.set(accountId, generationOf(accountId) + 1);
    if (outcome.ok) {
      slots.delete(id);
      emit(accountId, key, McpSignInState.SignedIn);
      return;
    }
    slot.state = McpSignInState.Failed;
    slot.message = outcome.message;
    slot.handle = null;
    emit(accountId, key, McpSignInState.Failed);
  };

  const start = async (input: StartMcpSignIn): Promise<McpSignInsDto> => {
    const account = findAccountRow(db, input.accountId);
    if (account === undefined || account.archived)
      throw new NotFoundError('account', input.accountId);
    const harness = harnessesOf(account.kind)[0];
    const candidate = signInCandidates(deps.plans()).find((c) => c.key === input.key);
    if (candidate === undefined) throw new NotFoundError('mcp server', input.key);
    if (harness === undefined || !drivenBy10db(harness))
      throw new ConflictError(
        'Only a Codex account signs in to a server here. Sign a Claude account in with its own Claude Code.',
      );
    if (!harnessReadsServer(harness, candidate.key))
      throw new NotFoundError('mcp server', input.key);
    let env: Readonly<Record<string, string>>;
    try {
      env = deps.launcher.probe(account).env;
    } catch (error) {
      if (error instanceof KeychainError || error instanceof AccountLaunchError)
        throw new ConflictError(error.message);
      throw error;
    }
    const home = env[HARNESS_TRAITS[harness].home.envVar];
    if (home === undefined || home === '')
      throw new ConflictError(
        `This account has no ${HARNESS_LABEL[harness]} folder to keep a sign-in in.`,
      );
    const id = slotKey(account.id, candidate.key);
    const under = slots.get(id);
    if (under?.state === McpSignInState.SigningIn) {
      // The page was opened already: open it again. A start still in progress has no page yet.
      await under.handle?.reopen().catch(() => undefined);
      return list();
    }
    const slot: Slot = {
      accountId: account.id,
      key: candidate.key,
      state: McpSignInState.SigningIn,
      message: null,
      handle: null,
    };
    slots.set(id, slot);
    emit(account.id, candidate.key, McpSignInState.SigningIn);
    const launch = async (): Promise<void> => {
      try {
        const handle = await deps.adapter.startMcpSignIn({
          kind: account.kind,
          harness,
          env,
          name: candidate.name,
          server: candidate.server,
          signal: shutdown.signal,
        });
        if (slots.get(id) !== slot) {
          // The daemon is stopping: nothing is left waiting on the browser.
          await handle.cancel();
          return;
        }
        slot.handle = handle;
        void handle.outcome.then((outcome) => {
          ended(account.id, candidate.key, slot, outcome);
        });
      } catch (error) {
        ended(account.id, candidate.key, slot, {
          ok: false,
          message:
            error instanceof McpSignInError
              ? error.message
              : 'The sign-in did not start. Try Sign in again.',
        });
      }
    };
    const launching = launch();
    starting.add(launching);
    await launching.finally(() => {
      starting.delete(launching);
    });
    return list();
  };

  return {
    list,
    start,
    async stopAll() {
      // A failed slot is a state the builder has not seen the end of; only sign-ins under way are cancelled.
      const stopping = [...slots.entries()].filter(
        ([, slot]) => slot.state === McpSignInState.SigningIn,
      );
      for (const [id] of stopping) slots.delete(id);
      shutdown.abort();
      cache.clear();
      // Together, so a quit waits one process's stop and not one after another.
      await Promise.all(
        stopping.map(async ([, slot]) => {
          await slot.handle?.cancel();
          emit(slot.accountId, slot.key, McpSignInState.NotSignedIn);
        }),
      );
      // A start that answers anyway cancels its own sign-in when it finds its slot gone.
      await Promise.all([...starting]);
    },
  };
}
