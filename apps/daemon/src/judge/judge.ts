import {
  AccountKind,
  decidesInSession,
  JUDGE_TIMEOUT_MS,
  JUDGE_UNATTENDED_ATTEMPTS,
  JUDGE_UNATTENDED_TIMEOUT_MS,
  JudgeBudget,
  mintId,
  type AccountId,
  type AskedDecision,
  JudgeDecision,
  isAskedDecision,
  isReplayDecision,
  type InboxItemId,
  type ReplayQuestion,
  type JudgeCallId,
  type JudgeConfig,
  type JudgeOutcome,
  type JudgeTestResultDto,
  type ProjectId,
  type TaskId,
  type TrustPrecedentId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  findAccountRow,
  getAccountRow,
  getJudgeConfig,
  getProject,
  getTask,
  insertJudgeCall,
  listAccountModels,
} from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { askModel, askModelNouls, type ModelQuestion } from './ask';
import { createBackoff, RETRY_BACKOFF_MS } from './backoff';
import { optionsText } from './choice-question';
import type { NoulQuestion } from './noul-questions';
import type { BedrockClientFactory } from './bedrock';
import { isTypeSafeModel, ModelApi, modelApi } from './openrouter';
import { NO_DECISION_CREDENTIAL, secretsOf, type JudgeCredential } from './credential';
import { JudgeTransientError, retryAfterMs } from './transient';
import type { JudgeCallHealth } from './outage';
import {
  parseSessionChoice,
  parseSessionNouls,
  sessionChoicePrompt,
  sessionNoulsPrompt,
} from './session-answer';
import { untilAborted } from './until-aborted';

/** Logged calls are kept this long; older rows are deleted at start-up and once a day after. */
export const JUDGE_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** A call keeps its stored input this long; the rest of its row stays for `JUDGE_LOG_RETENTION_MS`. */
export const JUDGE_INPUT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** The oldest creation time whose input is still kept at `now`: retention clears what is older. */
export const inputKeptSince = (now: Date): string =>
  new Date(now.getTime() - JUDGE_INPUT_RETENTION_MS).toISOString();
/** How long a question asked in a session on the project's own account may take: a CLI start is slow. */
export const SESSION_JUDGE_TIMEOUT_MS = 60_000;
/** How much later a session's own deadline is than the call's, so the call's timeout is the one logged. */
const SESSION_GRACE_MS = 5_000;
/** What a failed session call's detail ends with. */
export const DECISIONS_ACCOUNT_WOULD_SETTLE = 'A Decisions account would have settled it.';

/**
 * The decisions a session on the project's account never answers: limits block a live tool call, and the
 * ownership test runs for every shipped pull request in shadow, so it would spend the builder's plan unasked.
 */
const SESSION_EXCLUDED: ReadonlySet<JudgeDecision> = new Set([
  JudgeDecision.CrossesLimit,
  JudgeDecision.CrossesLimitSecond,
  JudgeDecision.OwnershipTest,
]);

/** What a limits decision's fallback says when the Decisions account is a plan login. */
export const PLAN_LOGIN_KEEPS_LIMIT_RULES =
  'Decisions run on a plan login, which answers no limits decision; its rule applies.';
/** What a call's fallback says when the plan login decisions run on can't take a question now. */
export const PLAN_LOGIN_CANT_ASK_NOW =
  'The plan login decisions run on is paused, over its cap or not signed in.';
/** What a call's fallback says, with no Decisions account, when the project's own plan login can't take a question now. */
export const PROJECT_PLAN_CANT_ASK_NOW =
  "The project's plan login can't take a question now: it is paused, over its cap, not signed in or has no model ready. A Decisions account would settle it.";

/**
 * What a call is about, so the session judge can find the project whose account it asks on; or, when the Decisions
 * account is a plan login, that account and the decision's model.
 */
export interface SessionScope {
  readonly taskId?: TaskId | undefined;
  readonly workstreamId?: WorkstreamId | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly account?: { readonly id: AccountId; readonly model: string } | undefined;
}

/** A one-shot, tool-less question on a project's own account. */
export interface SessionAsker {
  /** The model it runs on, as the account launches it: the call's logged model. */
  readonly model: string;
  /** Answers the model's text; rejects on a timeout, a withdrawal or a failed start. */
  ask(
    prompt: string,
    opts: { readonly signal: AbortSignal; readonly timeoutMs: number },
  ): Promise<string>;
}
/** The connection test waits longer: it may be the first call to a cold model. */
const TEST_TIMEOUT_MS = 15_000;

export interface JudgeRequest {
  readonly decision: AskedDecision;
  /** The content the question is about: task text and a capped diff. */
  readonly state: string;
  readonly question: string;
  readonly options: readonly [string, ...string[]];
  /** What each option means, by option. The call's logged question carries them as text. */
  readonly criteria?: Readonly<Record<string, string>>;
  /** Who waits on the call; attended when absent. */
  readonly budget?: JudgeBudget;
  readonly workstreamId?: WorkstreamId;
  readonly taskId?: TaskId;
  /** The project the call is about, when the caller has it: only for finding its account, never logged. */
  readonly projectId?: ProjectId;
  /** The Inbox item the question is about, logged so what the builder does with it can score the answer. */
  readonly subject?: InboxItemId;
  readonly signal?: AbortSignal;
}

export type JudgeAnswer =
  | {
      readonly kind: 'answered';
      readonly choice: string;
      readonly confidence: number;
      readonly model: string;
      readonly latencyMs: number;
      readonly costUsd: number | null;
      readonly callId: JudgeCallId;
    }
  | {
      readonly kind: 'fallback';
      readonly reason: 'off' | 'no_key' | 'timeout' | 'error' | 'stopped';
      readonly detail: string;
      /** The last try's error may clear on its own (HTTP 408, 429 or 5xx, a dropped connection). */
      readonly transient?: true;
      readonly callId: JudgeCallId;
    };

/** A decision asked as yes/no questions about a structured state. */
export interface AssessRequest {
  readonly decision: AskedDecision;
  /** The content the questions are about, as named fields. */
  readonly state: Readonly<Record<string, unknown>>;
  /** By question id; each question carries its whole meaning, since the id is not sent as a question. */
  readonly questions: Readonly<Record<string, NoulQuestion>>;
  /** What the call's row records of the answers at the decision's floor; pure, so the caller can read them again. */
  readonly read: (probabilities: Readonly<Record<string, number>>, floor: number) => AssessReading;
  /** How long one try of this call may take; the budget's own timeout when absent. */
  readonly timeoutMs?: number;
  /** Who waits on the call; attended when absent. */
  readonly budget?: JudgeBudget;
  /**
   * Tries for a call that may be asked again after a timeout or a transient error, all of them within `withinMs`
   * of the first; the budget's own tries, with no shared deadline, when absent.
   */
  readonly retry?: JudgeRetry;
  /**
   * A second opinion: its failures are its own, so they neither raise the judge's outage card nor show as the
   * account falling back to rules.
   */
  readonly secondary?: boolean;
  readonly workstreamId?: WorkstreamId;
  readonly taskId?: TaskId;
  /** The project the call is about, when the caller has it: only for finding its account, never logged. */
  readonly projectId?: ProjectId;
  /** The precedent the state shows; the row names it only when the reading is `byPrecedent`. */
  readonly precedentId?: TrustPrecedentId;
  /** The program the call runs, written on every row of the call. */
  readonly programKey?: string | null;
  readonly signal?: AbortSignal;
}

/** What a call's row records of its answers. */
export interface AssessReading {
  readonly answer: string;
  readonly confidence: number;
  readonly outcome: JudgeOutcome;
  /** The answers allowed the call through a precedent: the row records which. */
  readonly byPrecedent?: true;
}

export type AssessAnswer =
  | {
      readonly kind: 'answered';
      /** Each question's probability of yes, by id. */
      readonly probabilities: Readonly<Record<string, number>>;
      /** The decision's floor when it was asked, so the caller reads the answers at the level the row did. */
      readonly floor: number;
      readonly model: string;
      readonly latencyMs: number;
      readonly costUsd: number | null;
      readonly callId: JudgeCallId;
    }
  | Extract<JudgeAnswer, { readonly kind: 'fallback' }>;

/** What a call's row holds of its answer, whatever was asked. */
interface LoggedAnswer {
  readonly answer: string | null;
  readonly confidence: number | null;
  readonly probabilities?: Readonly<Record<string, number>>;
  readonly outcome: JudgeOutcome;
  readonly costUsd: number | null;
  readonly byPrecedent?: true;
}

type Decided<T> =
  | {
      readonly kind: 'answered';
      readonly answer: T;
      readonly floor: number;
      readonly latencyMs: number;
      readonly callId: JudgeCallId;
    }
  | Extract<JudgeAnswer, { readonly kind: 'fallback' }>;

/** What a decision asks of the judge. */
export interface Judge {
  /**
   * The daemon was started with `TENDB_JUDGE=off`. A decision then keeps today's rule without calling
   * `choose`, so no fallback row is logged for each of them.
   */
  readonly off: boolean;
  /**
   * Asks the decision's configured model one question and logs the call. Never throws: off, no key,
   * a timeout, an HTTP error or an answer that does not parse is a `fallback`, and the caller applies
   * today's rule. The caller records what it did with an answer through `recordJudgeOutcome`.
   */
  choose(req: JudgeRequest): Promise<JudgeAnswer>;
  /**
   * Asks the decision's model yes/no questions and logs the call with every probability and what `read` makes of
   * them. Never throws; a call that can't answer is a `fallback`, as for `choose`.
   */
  assess(req: AssessRequest): Promise<AssessAnswer>;
  /**
   * Whether `decision` can be asked now: the daemon isn't off, the master switch and the decision's are on, and
   * the key reads within `JUDGE_TIMEOUT_MS`, or, with no Decisions account, the session judge can ask on the
   * project of `scope`. Calls no model and logs nothing.
   */
  ready(decision: JudgeDecision, scope?: SessionScope, signal?: AbortSignal): Promise<boolean>;
}

export interface JudgeService extends Judge {
  /**
   * One tiny call with `account`'s key, to check the key, the connection and that `model` (the review decision's
   * model when none is given) answers a decision 10db can use, asked the way `kind` says. Logs nothing.
   */
  test(account: AccountId, model?: string, kind?: JudgeTestKind): Promise<JudgeTestResultDto>;
  /**
   * Why the account's latest call fell back to rules (a rejected key, an expired profile, a timeout, no credential),
   * or null when its latest call answered or none ran since the daemon started.
   */
  lastFallback(account: AccountId): string | null;
}

export interface JudgeDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  /**
   * The credential of the account `accountId`, read fresh for every call; null when there is none: no account,
   * an archived or unable account, or a secret that is missing or changed.
   */
  /** Builds Bedrock's runtime client; the SDK's own when absent. */
  readonly bedrockClient?: BedrockClientFactory;
  readonly readCredential: (accountId: AccountId | null) => Promise<JudgeCredential | null>;
  /** The ids of OpenRouter's decision models, which say which endpoint a model answers on; null when unknown. Never waits. */
  readonly decisionModelIds: () => ReadonlySet<string> | null;
  /** The daemon was started with `TENDB_JUDGE=off`: no key is read and nothing is sent. */
  readonly off: boolean;
  readonly logger: Logger;
  readonly timeoutMs?: number;
  /** Told how each decision's call went, so an outage the builder must fix is raised once. */
  readonly onCallHealth?: (health: JudgeCallHealth) => void;
  /**
   * Asks in a one-shot session: on the scope's `account` when the Decisions account is a plan login, else, with no
   * Decisions account, on the call's project's own plan account; null when that account can't. Absent: no call is
   * asked that way.
   */
  readonly sessionJudge?: (scope: SessionScope) => SessionAsker | null;
}

/** What a session asks and how its reply is read. */
interface SessionQuestion<T> {
  readonly prompt: string;
  readonly parse: (text: string, model: string) => T;
}

/** How a call bounded by a timeout and the caller's signal went. */
type Bounded<T> =
  | { readonly kind: 'answered'; readonly answer: T; readonly latencyMs: number }
  | {
      readonly kind: 'fallback';
      readonly reason: 'timeout' | 'error' | 'stopped';
      readonly detail: string;
      readonly latencyMs: number;
      /** Set for an error that may clear on its own, with the wait the provider asked for. */
      readonly transient?: Transient;
    };

/** An error worth another try, and the wait its provider asked for (null: none). */
interface Transient {
  readonly retryAfterMs: number | null;
}

/** How many tries a call makes, and the deadline they share. */
export interface JudgeRetry {
  readonly attempts: number;
  readonly withinMs: number;
}

/** The longest Retry-After waited for: a provider asking for longer is down for this call. */
const RETRY_AFTER_MAX_MS = 10_000;
/** The least time worth a try: a deadline nearer than this ends the tries. */
const RETRY_MIN_TRY_MS = 1_000;
/** What a call's fallback says when the caller's signal ended it. */
const STOPPED_DETAIL = 'Stopped by a cancel or a shutdown';

const FALLBACK_OUTCOME = {
  off: 'fallback_off',
  no_key: 'fallback_no_key',
  timeout: 'fallback_timeout',
  error: 'fallback_error',
  stopped: 'stopped',
} as const satisfies Record<string, JudgeOutcome>;

/** The kind of account a try ran on: the provider an outage card names. Null when no credential was read. */
type TriedOn = JudgeCredential['kind'] | null;

type Attempt<T> =
  | {
      readonly kind: 'answered';
      readonly answer: T;
      readonly latencyMs: number;
      readonly accountKind: TriedOn;
    }
  | {
      readonly kind: 'fallback';
      readonly reason: 'no_key' | 'timeout' | 'error' | 'stopped';
      readonly detail: string;
      readonly latencyMs: number | null;
      readonly accountKind: TriedOn;
      readonly transient?: Transient;
    };

const TEST_STATE =
  'The change renames one local variable in one file; the tests that cover it pass.';
const TEST_QUESTION = 'Does this change need an independent code review before it ships?';
const TEST_OPTIONS = ['review', 'skip'] as const;
const TEST_NOULS = {
  needs_review: {
    instructions: TEST_QUESTION,
    criteria: { true: 'It needs a review first.', false: 'It can ship without one.' },
  },
} as const satisfies Record<string, NoulQuestion>;

/** What a model test asks: a choice, as most decisions do, or yes/no questions, as the limits decisions do. */
export const JudgeTestKind = { Choice: 'choice', Nouls: 'nouls' } as const;
export type JudgeTestKind = (typeof JudgeTestKind)[keyof typeof JudgeTestKind];

/** What every call carries to its transport, whatever it asks. */
type Transport = Pick<
  ModelQuestion,
  'model' | 'api' | 'price' | 'credential' | 'bedrockClient' | 'maxAttempts' | 'fetch' | 'signal'
>;

/** The choice a request asks, as the transport takes it. */
function choiceOf(
  req: JudgeRequest,
): Pick<ModelQuestion, 'state' | 'question' | 'options' | 'criteria'> {
  return {
    state: req.state,
    question: req.question,
    options: req.options,
    ...(req.criteria === undefined ? {} : { criteria: req.criteria }),
  };
}

/** The choice a request asked, without what it sent about: that is the row's `state`. */
function askedOf(req: JudgeRequest): ReplayQuestion {
  return {
    question: req.question,
    options: [...req.options],
    ...(req.criteria === undefined ? {} : { criteria: { ...req.criteria } }),
  };
}

/**
 * The OpenRouter endpoint yes/no questions go to: the decisions endpoint for a TypeSafe model or a model the list
 * names, and chat for every other model. With the list unread any other model is asked as a chat model, since only
 * TypeSafe's are known to answer a `noul` on the decisions endpoint.
 */
function noulApi(model: string, decisionModels: () => ReadonlySet<string> | null): ModelApi {
  if (modelApi(model, decisionModels) === ModelApi.Chat) return ModelApi.Chat;
  return decisionModels() !== null || isTypeSafeModel(model) ? ModelApi.Decisions : ModelApi.Chat;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

export function createJudge(deps: JudgeDeps): JudgeService {
  /** Replaces every secret wherever it appears, so a server that echoes one back cannot put it in a log. */
  function scrub(text: string, credential: JudgeCredential | null): string {
    return secretsOf(credential).reduce(
      (out, secret) => (secret.length === 0 ? out : out.split(secret).join('[key]')),
      text,
    );
  }

  /** The latest outcome of a call on each account: the reason it fell back, or null when it answered. */
  const lastFallbacks = new Map<AccountId, string | null>();

  /** The accounts and models a call with its own `retry` leaves alone for now. */
  const backoff = createBackoff(deps.clock);

  /** What the account lists as the model's price per million tokens; undefined when it lists none. */
  function listedPrice(accountId: AccountId | null, model: string): ModelQuestion['price'] {
    if (accountId === null) return undefined;
    const row = listAccountModels(deps.state.db, accountId).find((m) => m.launchId === model);
    return row?.inputPrice == null || row.outputPrice === null
      ? undefined
      : { inputUsdPerMillion: row.inputPrice, outputUsdPerMillion: row.outputPrice };
  }

  /**
   * One call to `model`, bounded by `timeoutMs` on the injected clock and by the caller's signal; `send` asks the
   * question on the transport it is handed.
   */
  async function attempt<T>(
    model: string,
    accountId: AccountId | null,
    q: { readonly signal?: AbortSignal | undefined; readonly retry?: JudgeRetry | undefined },
    timeoutMs: number,
    send: (transport: Transport) => Promise<T>,
  ): Promise<Attempt<T>> {
    const read: { credential: JudgeCredential | null } = { credential: null };
    const result = await bounded(
      q.signal,
      timeoutMs,
      async (signal) => {
        // The credential read is part of the call: a slow Keychain counts against the same timeout.
        const credential = await untilAborted(deps.readCredential(accountId), signal);
        read.credential = credential;
        // A call cut short while the key was read sends nothing.
        signal.throwIfAborted();
        if (credential === null) return null;
        const price =
          credential.kind === AccountKind.OpenRouter ? undefined : listedPrice(accountId, model);
        const answer = await untilAborted(
          send({
            model,
            api:
              credential.kind === AccountKind.OpenRouter
                ? modelApi(model, deps.decisionModelIds)
                : ModelApi.Chat,
            ...(price === undefined ? {} : { price }),
            credential,
            ...(deps.bedrockClient === undefined ? {} : { bedrockClient: deps.bedrockClient }),
            // A call with its own tries counts every request, so its client makes one a try.
            ...(q.retry === undefined ? {} : { maxAttempts: 1 }),
            fetch: deps.fetch,
            signal,
          }),
          // A credential lookup the SDK makes before it reads the signal (an SSO profile) is bounded too.
          signal,
        );
        return { answer };
      },
      (error) => scrub(messageOf(error), read.credential),
    );
    const accountKind = read.credential?.kind ?? null;
    if (result.kind === 'fallback') return { ...result, accountKind };
    if (result.answer === null)
      return {
        kind: 'fallback',
        reason: 'no_key',
        detail: NO_DECISION_CREDENTIAL,
        latencyMs: null,
        accountKind: null,
      };
    return {
      kind: 'answered',
      answer: result.answer.answer,
      latencyMs: result.latencyMs,
      accountKind,
    };
  }

  /**
   * How long to wait before another try of a failed one, the `tries`th: none after a timeout; after a transient
   * error, for a call with its own `retry` only, the provider's Retry-After or a doubling backoff. Null when
   * another try would fail the same way or the provider asked for longer than `RETRY_AFTER_MAX_MS`.
   */
  function retryWait(
    failed: { readonly reason: string; readonly transient?: Transient },
    tries: number,
    retries: boolean,
  ): number | null {
    if (failed.reason === 'timeout') return 0;
    if (!retries || failed.reason !== 'error' || failed.transient === undefined) return null;
    const asked = failed.transient.retryAfterMs;
    if (asked === null) return RETRY_BACKOFF_MS * 2 ** (tries - 1);
    return asked > RETRY_AFTER_MAX_MS ? null : asked;
  }

  /** Waits `ms` on the injected clock; false when the caller's signal stopped the wait. */
  function pause(ms: number, signal: AbortSignal | undefined): Promise<boolean> {
    return new Promise((resolve) => {
      if (signal?.aborted === true) {
        resolve(false);
        return;
      }
      const onAbort = (): void => {
        timer.cancel();
        resolve(false);
      };
      const timer = deps.clock.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve(true);
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Runs `run` bounded by `timeoutMs` on the injected clock and by the caller's signal: a timeout, a stop by the
   * caller and an error each come back as a fallback, `errorText` giving an error's detail.
   */
  async function bounded<T>(
    callerSignal: AbortSignal | undefined,
    timeoutMs: number,
    run: (signal: AbortSignal) => Promise<T>,
    errorText: (error: unknown) => string,
  ): Promise<Bounded<T>> {
    const controller = new AbortController();
    const timeout = { fired: false };
    const timer = deps.clock.setTimeout(() => {
      timeout.fired = true;
      controller.abort();
    }, timeoutMs);
    const onCallerAbort = (): void => {
      controller.abort();
    };
    if (callerSignal?.aborted) controller.abort();
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    const started = deps.clock.now().getTime();
    const elapsed = (): number => deps.clock.now().getTime() - started;
    try {
      const answer = await run(controller.signal);
      return { kind: 'answered', answer, latencyMs: elapsed() };
    } catch (error) {
      if (timeout.fired)
        return {
          kind: 'fallback',
          reason: 'timeout',
          detail: `No answer within ${String(timeoutMs / 1000)} s`,
          latencyMs: elapsed(),
        };
      // The caller's signal is a cancel or a shutdown: the call did not fail, it was stopped.
      if (callerSignal?.aborted)
        return {
          kind: 'fallback',
          reason: 'stopped',
          detail: STOPPED_DETAIL,
          latencyMs: elapsed(),
        };
      return {
        kind: 'fallback',
        reason: 'error',
        detail: errorText(error),
        latencyMs: elapsed(),
        ...(error instanceof JudgeTransientError
          ? {
              transient: {
                retryAfterMs: retryAfterMs(error.retryAfter, deps.clock.now().getTime()),
              },
            }
          : {}),
      };
    } finally {
      timer.cancel();
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  }

  /** The session judge's asker for a call's scope, or null when it has none or fails to find one. */
  function sessionAskerFor(decision: JudgeDecision, scope: SessionScope): SessionAsker | null {
    if (deps.sessionJudge === undefined || SESSION_EXCLUDED.has(decision)) return null;
    try {
      return deps.sessionJudge(scope);
    } catch (error) {
      deps.logger.warn({ err: error, decision }, 'session judge could not be prepared');
      return null;
    }
  }

  /** The Decisions account when it is a live plan login, which answers in a session; else null. */
  function planDecisionsAccount(accountId: AccountId | null): AccountId | null {
    if (accountId === null) return null;
    const row = findAccountRow(deps.state.db, accountId);
    return row !== undefined && !row.archived && decidesInSession(row.kind) ? row.id : null;
  }

  /**
   * Where a call is asked in a session: the plan login decisions run on, or with no Decisions account the call's
   * project. `plan` is the plan Decisions account, null when there is none.
   */
  type SessionRoute =
    | { readonly kind: 'direct' }
    | { readonly kind: 'session'; readonly asker: SessionAsker; readonly plan: AccountId | null }
    | { readonly kind: 'plan_declined'; readonly detail: string; readonly plan: AccountId | null };

  /** Whether the call's own project runs on a plan login, which would answer in a session. */
  function projectOnPlanLogin(scope: SessionScope): boolean {
    try {
      const projectId =
        scope.projectId ??
        (scope.taskId === undefined ? undefined : getTask(deps.state.db, scope.taskId).projectId);
      if (projectId === undefined) return false;
      const account = getAccountRow(deps.state.db, getProject(deps.state.db, projectId).accountId);
      return decidesInSession(account.kind);
    } catch {
      return false;
    }
  }

  function sessionRoute(
    config: JudgeConfig,
    decision: AskedDecision,
    scope: SessionScope,
  ): SessionRoute {
    const plan = planDecisionsAccount(config.accountId);
    if (plan === null) {
      if (config.accountId !== null) return { kind: 'direct' };
      const asker = sessionAskerFor(decision, scope);
      if (asker !== null) return { kind: 'session', asker, plan: null };
      // A project on a plan login that can't be asked now has no key to fall back to: say so, not "no key".
      return deps.sessionJudge !== undefined &&
        !SESSION_EXCLUDED.has(decision) &&
        projectOnPlanLogin(scope)
        ? { kind: 'plan_declined', detail: PROJECT_PLAN_CANT_ASK_NOW, plan: null }
        : { kind: 'direct' };
    }
    // A limits decision blocks a live tool call, where a CLI start is too slow: on a plan login it keeps its rule.
    if (SESSION_EXCLUDED.has(decision))
      return { kind: 'plan_declined', detail: PLAN_LOGIN_KEEPS_LIMIT_RULES, plan };
    const asker = sessionAskerFor(decision, {
      account: { id: plan, model: config.decisions[decision].model },
    });
    return asker === null
      ? { kind: 'plan_declined', detail: PLAN_LOGIN_CANT_ASK_NOW, plan }
      : { kind: 'session', asker, plan };
  }

  /**
   * One logged call of `decision`: the config, the switches, the call and its row. `logged` turns an answer into
   * the row's answer, confidence and outcome. Never throws.
   */
  async function decide<T>(
    req: {
      readonly decision: AskedDecision;
      readonly state: string;
      readonly question: string;
      readonly workstreamId?: WorkstreamId | undefined;
      readonly taskId?: TaskId | undefined;
      readonly projectId?: ProjectId | undefined;
      readonly signal?: AbortSignal | undefined;
      readonly timeoutMs?: number | undefined;
      readonly budget?: JudgeBudget | undefined;
      readonly retry?: JudgeRetry | undefined;
      readonly secondary?: boolean | undefined;
      readonly precedentId?: TrustPrecedentId | undefined;
      readonly programKey?: string | null | undefined;
      /** The choice asked, kept with the row for a decision a replay scores. */
      readonly asked?: ReplayQuestion | undefined;
      readonly subject?: InboxItemId | undefined;
    },
    send: (transport: Transport) => Promise<T>,
    session: SessionQuestion<T>,
    logged: (answer: T, floor: number) => LoggedAnswer,
  ): Promise<Decided<T>> {
    let model = '';
    // A second opinion's health is not the judge's: it reports nothing.
    const health = (h: JudgeCallHealth): void => {
      if (req.secondary !== true) deps.onCallHealth?.(h);
    };
    try {
      const config = getJudgeConfig(deps.state.db);
      const decision = config.decisions[req.decision];
      model = decision.model;
      let attempts = 1;
      const log = (fields: LoggedAnswer & { readonly latencyMs: number | null }): JudgeCallId =>
        deps.state.write((ctx) =>
          insertJudgeCall(ctx, {
            decision: req.decision,
            model,
            state: req.state,
            question: req.question,
            answer: fields.answer,
            confidence: fields.confidence,
            probabilities: fields.probabilities ?? null,
            outcome: fields.outcome,
            latencyMs: fields.latencyMs,
            attempts,
            costUsd: fields.costUsd,
            workstreamId: req.workstreamId ?? null,
            taskId: req.taskId ?? null,
            precedentId: fields.byPrecedent === true ? (req.precedentId ?? null) : null,
            programKey: req.programKey ?? null,
            asked: req.asked ?? null,
            subject: req.subject ?? null,
          }),
        );
      const fallback = (
        reason: keyof typeof FALLBACK_OUTCOME,
        detail: string,
        latencyMs: number | null,
        transient = false,
      ): Decided<T> => ({
        kind: 'fallback',
        reason,
        detail,
        ...(transient ? { transient: true } : {}),
        callId: log({
          answer: null,
          confidence: null,
          outcome: FALLBACK_OUTCOME[reason],
          latencyMs,
          costUsd: null,
        }),
      });

      if (deps.off) {
        health({ kind: 'off' });
        return fallback('off', 'Started with TENDB_JUDGE=off', null);
      }
      // One decision switched off says nothing of the judge's health: only the whole judge off does.
      if (!config.enabled) health({ kind: 'off' });
      if (!config.enabled || !decision.enabled)
        return fallback('off', 'Switched off in Settings', null);

      const route = sessionRoute(config, req.decision, req);
      // A plan login's fallbacks say nothing of an API's health, so the outage watch is never told of them.
      if (route.kind === 'plan_declined') {
        if (route.plan !== null && req.secondary !== true)
          lastFallbacks.set(route.plan, route.detail);
        return fallback('no_key', route.detail, null);
      }
      if (route.kind === 'session') {
        const { asker, plan } = route;
        // The session's health is not an API's: it reports nothing to the outage watch.
        model = asker.model;
        const timeoutMs = Math.max(req.timeoutMs ?? 0, SESSION_JUDGE_TIMEOUT_MS);
        const result = await bounded(
          req.signal,
          timeoutMs,
          async (signal) =>
            session.parse(
              // The session's own deadline is later, so this call's timeout is the one that ends it.
              await untilAborted(
                asker.ask(session.prompt, { signal, timeoutMs: timeoutMs + SESSION_GRACE_MS }),
                signal,
              ),
              asker.model,
            ),
          messageOf,
        );
        // On the plan Decisions account the session's outcome is the account's, which Settings › Decisions shows.
        if (
          plan !== null &&
          req.secondary !== true &&
          !(result.kind === 'fallback' && result.reason === 'stopped')
        )
          lastFallbacks.set(plan, result.kind === 'fallback' ? result.detail : null);
        if (result.kind === 'fallback')
          return fallback(
            result.reason,
            result.reason === 'stopped' || plan !== null
              ? result.detail
              : `${result.detail.replace(/\.$/, '')}. ${DECISIONS_ACCOUNT_WOULD_SETTLE}`,
            result.latencyMs,
          );
        const callId = log({
          ...logged(result.answer, decision.floor),
          latencyMs: result.latencyMs,
        });
        return {
          kind: 'answered',
          answer: result.answer,
          floor: decision.floor,
          latencyMs: result.latencyMs,
          callId,
        };
      }

      const unattended = req.budget === JudgeBudget.Unattended;
      const tryMs =
        req.timeoutMs ??
        (unattended ? JUDGE_UNATTENDED_TIMEOUT_MS : (deps.timeoutMs ?? JUDGE_TIMEOUT_MS));
      // A call with its own `retry` shares one backoff per account and model with every session's calls.
      const gate = req.retry === undefined ? null : `${config.accountId ?? ''}|${model}`;
      const turn = gate === null ? null : backoff.enter(gate);
      // A transient fallback, so the caller does not take the provider for down: its window ends by itself.
      if (turn?.kind === 'held') return fallback('error', turn.detail, null, true);
      const probe = turn?.kind === 'probe';
      const maxAttempts = probe
        ? 1
        : (req.retry?.attempts ?? (unattended ? JUDGE_UNATTENDED_ATTEMPTS : 1));
      // Set when another call opened the window while this one waited: this one tries no more and leaves it be.
      let yielded = false;
      const started = deps.clock.now().getTime();
      const deadline = req.retry === undefined ? null : started + req.retry.withinMs;
      const leftMs = (): number =>
        deadline === null ? tryMs : Math.min(tryMs, deadline - deps.clock.now().getTime());
      let result = await attempt(model, config.accountId, req, leftMs(), send);
      // A slow answer is tried again, and an error that may clear when the call has its own `retry`; any other
      // would fail the same way.
      while (result.kind === 'fallback' && attempts < maxAttempts && req.signal?.aborted !== true) {
        const waitMs = retryWait(result, attempts, req.retry !== undefined);
        if (waitMs === null) break;
        if (deadline !== null && deadline - deps.clock.now().getTime() - waitMs < RETRY_MIN_TRY_MS)
          break;
        if (waitMs > 0 && !(await pause(waitMs, req.signal))) break;
        if (gate !== null && backoff.isOpen(gate)) {
          yielded = true;
          break;
        }
        attempts += 1;
        result = await attempt(model, config.accountId, req, leftMs(), send);
      }
      // A cancel or a shutdown between tries, or during the wait for one, stopped the call: it did not fail.
      if (result.kind === 'fallback' && req.signal?.aborted === true)
        result = {
          kind: 'fallback',
          reason: 'stopped',
          detail: STOPPED_DETAIL,
          latencyMs: result.latencyMs,
          accountKind: result.accountKind,
        };
      if (gate !== null) {
        if (result.kind === 'answered') backoff.close(gate);
        else if (result.reason === 'stopped') {
          if (probe) backoff.release(gate);
        } else if (result.transient !== undefined) {
          if (!yielded) backoff.open(gate, result.detail, result.transient.retryAfterMs);
        } else if (probe) backoff.close(gate);
      }
      if (attempts > 1) {
        const waitedMs = deps.clock.now().getTime() - started;
        if (result.kind === 'answered') result = { ...result, latencyMs: waitedMs };
        else
          result = {
            ...result,
            latencyMs: waitedMs,
            ...(result.reason === 'timeout' || result.transient !== undefined
              ? { detail: `${result.detail} in ${String(attempts)} tries` }
              : {}),
          };
      }
      // A decision's own calls say whether the account is answering; a test of another model does not.
      if (
        req.secondary !== true &&
        config.accountId !== null &&
        !(result.kind === 'fallback' && result.reason === 'stopped')
      )
        lastFallbacks.set(config.accountId, result.kind === 'fallback' ? result.detail : null);
      if (result.kind === 'fallback') {
        if (result.reason !== 'stopped')
          health({
            kind: 'failed',
            reason: result.reason,
            detail: result.detail,
            model,
            accountKind: result.accountKind,
            ...(req.taskId === undefined ? {} : { taskId: req.taskId }),
            ...(req.workstreamId === undefined ? {} : { workstreamId: req.workstreamId }),
          });
        return fallback(
          result.reason,
          result.detail,
          result.latencyMs,
          result.transient !== undefined,
        );
      }
      health({ kind: 'answered' });
      const callId = log({
        ...logged(result.answer, decision.floor),
        latencyMs: result.latencyMs,
      });
      return {
        kind: 'answered',
        answer: result.answer,
        floor: decision.floor,
        latencyMs: result.latencyMs,
        callId,
      };
    } catch (error) {
      // The log or the config could not be read or written: with nothing recorded, the caller applies today's rule.
      deps.logger.error({ err: error, decision: req.decision, model }, 'judge call failed');
      return {
        kind: 'fallback',
        reason: 'error',
        detail: messageOf(error),
        // Nothing was logged under this id, so recording an outcome against it changes nothing.
        callId: mintId('JudgeCall'),
      };
    }
  }

  async function choose(req: JudgeRequest): Promise<JudgeAnswer> {
    const decided = await decide(
      {
        ...req,
        question:
          req.criteria === undefined
            ? req.question
            : `${req.question}\nOptions:${optionsText(req)}`,
        ...(isReplayDecision(req.decision) ? { asked: askedOf(req) } : {}),
      },
      (transport) => askModel({ ...transport, ...choiceOf(req) }),
      {
        prompt: sessionChoicePrompt(choiceOf(req)),
        parse: (text, model) => parseSessionChoice(req, text, model),
      },
      // Provisional: the decision that acts on the answer replaces it with `acted` or `below_floor`.
      (answer, floor) => ({
        answer: answer.choice,
        confidence: answer.confidence,
        outcome: answer.confidence >= floor ? 'acted' : 'below_floor',
        costUsd: answer.costUsd,
      }),
    );
    if (decided.kind === 'fallback') return decided;
    const { answer } = decided;
    return {
      kind: 'answered',
      choice: answer.choice,
      confidence: answer.confidence,
      model: answer.model,
      latencyMs: decided.latencyMs,
      costUsd: answer.costUsd,
      callId: decided.callId,
    };
  }

  async function assess(req: AssessRequest): Promise<AssessAnswer> {
    const decided = await decide(
      {
        ...req,
        state: JSON.stringify(req.state, null, 2),
        question: Object.entries(req.questions)
          .map(([id, q]) => `${id}: ${q.instructions}`)
          .join('\n'),
      },
      (transport) =>
        askModelNouls({
          ...transport,
          api: noulTransportApi(transport),
          state: req.state,
          questions: req.questions,
        }),
      {
        prompt: sessionNoulsPrompt(req),
        parse: (text, model) => parseSessionNouls(req, text, model),
      },
      (answer, floor) => ({
        ...req.read(answer.probabilities, floor),
        probabilities: answer.probabilities,
        costUsd: answer.costUsd,
      }),
    );
    if (decided.kind === 'fallback') return decided;
    return {
      kind: 'answered',
      probabilities: decided.answer.probabilities,
      floor: decided.floor,
      model: decided.answer.model,
      latencyMs: decided.latencyMs,
      costUsd: decided.answer.costUsd,
      callId: decided.callId,
    };
  }

  /** The API yes/no questions go to on the transport's account: on OpenRouter it may differ from a choice's. */
  function noulTransportApi(transport: Transport): ModelApi {
    return transport.credential.kind === AccountKind.OpenRouter
      ? noulApi(transport.model, deps.decisionModelIds)
      : transport.api;
  }

  async function ready(
    decision: JudgeDecision,
    scope: SessionScope = {},
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (deps.off || !isAskedDecision(decision) || signal?.aborted === true) return false;
    const controller = new AbortController();
    const timer = deps.clock.setTimeout(() => {
      controller.abort();
    }, deps.timeoutMs ?? JUDGE_TIMEOUT_MS);
    try {
      const config = getJudgeConfig(deps.state.db);
      if (!config.enabled || !config.decisions[decision].enabled) return false;
      const route = sessionRoute(config, decision, scope);
      if (route.kind !== 'direct') return route.kind === 'session';
      const credential = await untilAborted(
        deps.readCredential(config.accountId),
        signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal]),
      );
      return credential !== null;
    } catch {
      // A key read that throws or doesn't answer in time means no call could run now.
      return false;
    } finally {
      timer.cancel();
    }
  }

  async function test(
    account: AccountId,
    model?: string,
    kind: JudgeTestKind = JudgeTestKind.Choice,
  ): Promise<JudgeTestResultDto> {
    if (deps.off) return { ok: false, error: 'This daemon was started with TENDB_JUDGE=off' };
    if (planDecisionsAccount(account) !== null)
      return testInSession(
        account,
        model ?? getJudgeConfig(deps.state.db).decisions[JudgeDecision.ShapeRecord].model,
        kind,
      );
    const send = (transport: Transport): Promise<{ model: string; costUsd: number | null }> =>
      kind === JudgeTestKind.Nouls
        ? askModelNouls({
            ...transport,
            api: noulTransportApi(transport),
            state: { change: TEST_STATE },
            questions: TEST_NOULS,
          })
        : askModel({
            ...transport,
            state: TEST_STATE,
            question: TEST_QUESTION,
            options: TEST_OPTIONS,
          });
    const result = await attempt(
      model ?? getJudgeConfig(deps.state.db).decisions[JudgeDecision.ShapeRecord].model,
      account,
      {},
      TEST_TIMEOUT_MS,
      send,
    );
    if (result.kind === 'fallback')
      return {
        ok: false,
        error: result.reason === 'no_key' ? NO_DECISION_CREDENTIAL : result.detail,
      };
    return {
      ok: true,
      model: result.answer.model,
      latencyMs: result.latencyMs,
      costUsd: result.answer.costUsd,
    };
  }

  /** The test decision asked in a session on a plan login, which has no API to call. */
  async function testInSession(
    account: AccountId,
    model: string,
    kind: JudgeTestKind,
  ): Promise<JudgeTestResultDto> {
    const asker =
      deps.sessionJudge === undefined
        ? null
        : deps.sessionJudge({ account: { id: account, model } });
    if (asker === null) return { ok: false, error: PLAN_LOGIN_CANT_ASK_NOW };
    const choice = { state: TEST_STATE, question: TEST_QUESTION, options: TEST_OPTIONS };
    const nouls = { state: { change: TEST_STATE }, questions: TEST_NOULS };
    const result = await bounded(
      undefined,
      SESSION_JUDGE_TIMEOUT_MS,
      async (signal) => {
        const text = await untilAborted(
          asker.ask(
            kind === JudgeTestKind.Nouls ? sessionNoulsPrompt(nouls) : sessionChoicePrompt(choice),
            {
              signal,
              timeoutMs: SESSION_JUDGE_TIMEOUT_MS + SESSION_GRACE_MS,
            },
          ),
          signal,
        );
        return kind === JudgeTestKind.Nouls
          ? parseSessionNouls(nouls, text, asker.model)
          : parseSessionChoice(choice, text, asker.model);
      },
      messageOf,
    );
    if (result.kind === 'fallback') return { ok: false, error: result.detail };
    return {
      ok: true,
      model: result.answer.model,
      latencyMs: result.latencyMs,
      costUsd: result.answer.costUsd,
    };
  }

  return {
    off: deps.off,
    choose,
    assess,
    ready,
    test,
    lastFallback: (account) => lastFallbacks.get(account) ?? null,
  };
}
