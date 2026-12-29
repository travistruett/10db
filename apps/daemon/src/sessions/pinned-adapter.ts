import { CopyVerdict } from '../environment';
import { createUnavailableAdapter } from './unavailable-adapter';
import {
  SessionEndReason,
  type AgentAdapter,
  type SessionEvent,
  type SessionHandle,
} from './types';

/** Where an agent CLI stands now: a path to run, or the reason no session can start on it. */
export type AdapterSource =
  | { readonly ready: true; readonly path: string }
  | { readonly ready: false; readonly message: string };

/** Told when a session that ran on `path` ends, and what its end says about that copy. */
export type SessionEndListener = (path: string, end: CopyVerdict) => void;

type Ended = Extract<SessionEvent, { readonly type: 'ended' }>;

/**
 * What a session's end says about its copy. A turn that finished proves the copy runs, whatever ends the
 * session later. Before that, an error is a crash, and so is a refusal before any prompt was handed over:
 * a copy that can't start a session (Codex's start steps, a Claude Code that dies before naming its
 * account) ends that way. A refusal after the prompt, a stop or a rate limit is about the account or the
 * builder, not the copy.
 */
function verdictOf(end: Ended, turnFinished: boolean): CopyVerdict {
  if (turnFinished) return CopyVerdict.Proved;
  switch (end.reason) {
    case SessionEndReason.Completed:
      return CopyVerdict.Proved;
    case SessionEndReason.Error:
      return CopyVerdict.Crashed;
    case SessionEndReason.SandboxRefused:
    case SessionEndReason.BillingRefused:
    case SessionEndReason.AccountRefused:
      return end.noPrompt === true ? CopyVerdict.Crashed : CopyVerdict.Neutral;
    case SessionEndReason.Stopped:
    case SessionEndReason.RateLimited:
    case SessionEndReason.ModelRefused:
      return CopyVerdict.Neutral;
  }
}

/** The session's events as they come, telling `onEnd` what its end says about the copy. */
async function* watchingEnd(
  events: AsyncIterable<SessionEvent>,
  onEnd: (verdict: CopyVerdict) => void,
): AsyncIterable<SessionEvent> {
  // A turn whose result is an error does not count: a copy whose every model call fails never finishes one.
  let turnFinished = false;
  for await (const event of events) {
    if (event.type === 'turn_complete' && event.result !== 'error') turnFinished = true;
    if (event.type === 'ended') onEnd(verdictOf(event, turnFinished));
    yield event;
  }
}

/**
 * An adapter that asks `source` on every call, so a copy still being fetched ends sessions with its
 * reason and the same adapter works once the copy is ready. A copy that is refused never runs. It
 * reports `capabilities` all the while, since what its agent can do doesn't depend on the copy. When
 * the copy changes (10db adopted a newer release), new sessions use the new one and sessions already
 * open finish on the adapter they started on, which is kept until `stop`.
 */
export function createPinnedAdapter(
  source: () => AdapterSource,
  build: (path: string) => AgentAdapter,
  capabilities: AgentAdapter['capabilities'],
  notes: AgentAdapter['takeoverNotes'] = () => [],
  onSessionEnd: SessionEndListener = () => undefined,
): AgentAdapter {
  const built = new Map<string, AgentAdapter>();
  const current = (): { readonly adapter: AgentAdapter; readonly path: string | null } => {
    const now = source();
    if (!now.ready)
      return { adapter: createUnavailableAdapter(now.message, capabilities, notes), path: null };
    const existing = built.get(now.path);
    if (existing) return { adapter: existing, path: now.path };
    const adapter = build(now.path);
    built.set(now.path, adapter);
    return { adapter, path: now.path };
  };
  const open = (spec: Parameters<AgentAdapter['open']>[0]): SessionHandle => {
    const { adapter, path } = current();
    const handle = adapter.open(spec);
    if (path === null) return handle;
    return {
      events: watchingEnd(handle.events, (verdict) => {
        onSessionEnd(path, verdict);
      }),
      send: (text, images, uuid, options) => {
        handle.send(text, images, uuid, options);
      },
      interrupt: () => handle.interrupt(),
      ...(handle.stopTask === undefined
        ? {}
        : { stopTask: (taskId: string) => handle.stopTask?.(taskId) ?? Promise.resolve() }),
      stop: () => handle.stop(),
      setModel: (model) => handle.setModel(model),
    };
  };
  return {
    capabilities: (account, model) => capabilities(account, model),
    takeoverCommand: (spec) => current().adapter.takeoverCommand(spec),
    takeoverNotes: (account) => notes(account),
    complete: (spec) => current().adapter.complete(spec),
    open,
    probeAccount: (probe) => current().adapter.probeAccount(probe),
    startLogin: (login) => current().adapter.startLogin(login),
    startMcpSignIn: (spec) => current().adapter.startMcpSignIn(spec),
    mcpAuthStatus: (spec) => current().adapter.mcpAuthStatus(spec),
    cachedConnectorNames: (account) => current().adapter.cachedConnectorNames?.(account),
    readClientUuids: (spec) => current().adapter.readClientUuids(spec),
    stop: async () => {
      await Promise.all(
        [...built.values()].map((adapter) => adapter.stop?.() ?? Promise.resolve()),
      );
    },
  };
}
