import {
  AccountKind,
  ConflictError,
  InvalidError,
  UpstreamError,
  type AccountId,
  type DecisionModelDto,
  type JudgeReplayPreviewDto,
  type JudgeReplayPreviewQuery,
  type JudgeReplayRequest,
  type JudgeReplayResultDto,
  type JudgeReplaysDto,
  type ReplayDecision,
} from '@10db/contracts';
import {
  findAccountRow,
  getJudgeConfig,
  isReplayable,
  listJudgeReplays,
  saveJudgeReplay,
  type JudgeReplayRow,
} from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import {
  askModel,
  inputKeptSince,
  JUDGE_INPUT_RETENTION_MS,
  ModelApi,
  type DecisionModelList,
  type JudgeCredential,
} from '../judge';
import type { Logger } from '../log';
import { agrees } from './score';
import { scorableCalls, type ScorableCall } from './truths';

/** A call that takes longer counts as unanswered. */
const CALL_TIMEOUT_MS = 12_000;
/** How many models are asked at once; each is sent its calls one after another. */
const MODELS_AT_ONCE = 6;
/** Bytes a provider may add around what 10db sends, and the most an answer to one choice runs to. */
const FRAMING_BYTES = 500;
const ANSWER_TOKENS = 200;
const PER_MILLION = 1_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Room for the last digits of adding the same bounds up in another order. */
const ROUNDING = 1 + 1e-9;

export interface DecisionReplayDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  readonly models: Pick<DecisionModelList, 'list'>;
  readonly readCredential: (accountId: AccountId) => Promise<JudgeCredential | null>;
  /** Started with `TENDB_JUDGE=off`: no Keychain item is read and nothing is sent. */
  readonly off: boolean;
  readonly logger: Logger;
}

export interface DecisionReplay {
  preview(query: JudgeReplayPreviewQuery): Promise<JudgeReplayPreviewDto>;
  /** Starts a run behind the call. Refused while one runs. */
  start(request: JudgeReplayRequest): Promise<JudgeReplaysDto>;
  list(): JudgeReplaysDto;
  /** Aborts the run in progress and resolves once it has ended. */
  stop(): Promise<void>;
}

type Target =
  | { readonly ok: true; readonly id: AccountId; readonly label: string; readonly key: string }
  | { readonly ok: false; readonly why: string };

/** A model with a listed price: without one there is no estimate to stay under. */
type PricedModel = DecisionModelDto & {
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
};

const isPriced = (model: DecisionModelDto): model is PricedModel =>
  model.inputUsdPerMillion !== null && model.outputUsdPerMillion !== null;

/**
 * The most one call to a model can cost: a token is at least a byte of what is sent, so the input can't run past
 * the bytes and the framing.
 */
function callBoundUsd(call: ScorableCall, model: PricedModel): number {
  const inputTokens =
    Buffer.byteLength(call.state) + Buffer.byteLength(JSON.stringify(call.asked)) + FRAMING_BYTES;
  return (
    (inputTokens * model.inputUsdPerMillion + ANSWER_TOKENS * model.outputUsdPerMillion) /
    PER_MILLION
  );
}

const modelBoundUsd = (calls: readonly ScorableCall[], model: PricedModel): number =>
  calls.reduce((sum, call) => sum + callBoundUsd(call, model), 0);

function resultOf(row: JudgeReplayRow): JudgeReplayResultDto {
  const { costUsd, costed, latencyMs, ...rest } = row;
  return {
    ...rest,
    costPerMillionUsd: costed === 0 ? null : (costUsd / costed) * PER_MILLION,
    secondsPerDecision: row.answered === 0 ? null : latencyMs / row.answered / 1000,
  };
}

export function createDecisionReplay(deps: DecisionReplayDeps): DecisionReplay {
  const stopped = new AbortController();
  let progress: { decision: ReplayDecision; modelsDone: number; models: number } | null = null;
  let run: Promise<void> = Promise.resolve();

  /** The Decisions account and its key. A replay goes to no other account, whatever else is added. */
  async function target(): Promise<Target> {
    if (deps.off)
      return { ok: false, why: '10db was started with TENDB_JUDGE=off, so nothing is sent.' };
    const { accountId } = getJudgeConfig(deps.state.db);
    const account = accountId === null ? undefined : findAccountRow(deps.state.db, accountId);
    if (!account || account.archived)
      return {
        ok: false,
        why: 'A replay runs on the Decisions account, and none is chosen. Choose an OpenRouter account for Decisions.',
      };
    if (account.kind !== AccountKind.OpenRouter)
      return {
        ok: false,
        why: `A replay asks OpenRouter's decision models on the Decisions account only, and "${account.label}" isn't an OpenRouter account.`,
      };
    const credential = await deps.readCredential(account.id);
    if (credential?.kind !== AccountKind.OpenRouter)
      return {
        ok: false,
        why: `10db can't read the key of "${account.label}". Check it in Settings › Accounts.`,
      };
    return { ok: true, id: account.id, label: account.label, key: credential.key };
  }

  /**
   * Every model a replay of a decision can ask. A `latest` alias would ask one of them twice, so only the one the
   * decision is set to is asked, which the chart needs to show where it stands.
   */
  async function askable(decision: ReplayDecision): Promise<PricedModel[]> {
    const { model: current } = getJudgeConfig(deps.state.db).decisions[decision];
    try {
      return (await deps.models.list()).models
        .filter(isPriced)
        .filter((m) => m.cantCall === null && (!m.latest || m.id === current));
    } catch (error) {
      throw new UpstreamError(
        error instanceof Error ? error.message : "OpenRouter's model list could not be read",
      );
    }
  }

  function sample(decision: ReplayDecision, limit: number) {
    const { logged, known } = scorableCalls(deps.state.db, decision, deps.clock.now());
    return { logged, known: known.length, calls: known.slice(0, limit) };
  }

  /** One call, or null when it failed or timed out. */
  async function ask(model: string, call: ScorableCall, key: string) {
    const [first, ...others] = call.asked.options;
    if (first === undefined) return null;
    const timeout = new AbortController();
    const timer = deps.clock.setTimeout(() => {
      timeout.abort();
    }, CALL_TIMEOUT_MS);
    try {
      return await askModel({
        credential: { kind: AccountKind.OpenRouter, key },
        api: ModelApi.Decisions,
        model,
        state: call.state,
        question: call.asked.question,
        options: [first, ...others],
        ...(call.asked.criteria === undefined ? {} : { criteria: call.asked.criteria }),
        fetch: deps.fetch,
        signal: AbortSignal.any([stopped.signal, timeout.signal]),
      });
    } catch (error) {
      deps.logger.debug({ err: error, model }, 'a replayed decision was not answered');
      return null;
    } finally {
      timer.cancel();
    }
  }

  interface Run {
    readonly decision: ReplayDecision;
    readonly calls: readonly ScorableCall[];
    readonly account: AccountId;
    readonly key: string;
    readonly maxUsd: number;
    /** What has been spent, and the bounds of the calls in flight. */
    spent: number;
    reserved: number;
  }

  /** A function, so the check after an await isn't narrowed away by the one before it. */
  const halted = (): boolean => stopped.signal.aborted;

  async function replayModel(r: Run, model: PricedModel): Promise<void> {
    const found = { sent: 0, answered: 0, scored: 0, agreed: 0 };
    const measured = { costUsd: 0, costed: 0, latencyMs: 0 };
    for (const call of r.calls) {
      // A later model may be asked long after the calls were picked, and the prune runs only daily.
      if (!isReplayable(deps.state.db, call.id, inputKeptSince(deps.clock.now()))) continue;
      const bound = callBoundUsd(call, model);
      if (r.spent + r.reserved + bound > r.maxUsd * ROUNDING) break;
      // Moving Decisions to another account ends the run: the key held is no longer the one the builder chose.
      if (halted() || getJudgeConfig(deps.state.db).accountId !== r.account) return;
      r.reserved += bound;
      const began = deps.clock.now().getTime();
      const answer = await ask(model.id, call, r.key);
      r.reserved -= bound;
      // A call that failed or reported no cost may still have been billed.
      r.spent += answer?.costUsd ?? bound;
      if (halted()) return;
      found.sent += 1;
      if (answer === null) continue;
      found.answered += 1;
      measured.latencyMs += deps.clock.now().getTime() - began;
      if (answer.costUsd !== null) {
        measured.costUsd += answer.costUsd;
        measured.costed += 1;
      }
      const agreed = agrees(call.truth, answer.choice, call.asked.options);
      if (agreed === null) continue;
      found.scored += 1;
      if (agreed) found.agreed += 1;
    }
    if (found.sent === 0) return;
    deps.state.write((ctx) => {
      saveJudgeReplay(ctx, {
        decision: r.decision,
        model: model.id,
        name: model.name,
        ranAt: ctx.now,
        ...found,
        ...measured,
      });
    });
  }

  async function replayAll(r: Run, models: readonly PricedModel[]): Promise<void> {
    const waiting = [...models];
    const worker = async (): Promise<void> => {
      for (let model = waiting.shift(); model !== undefined; model = waiting.shift()) {
        await replayModel(r, model);
        if (progress !== null) progress.modelsDone += 1;
      }
    };
    await Promise.all(Array.from({ length: MODELS_AT_ONCE }, worker));
  }

  const list = (): JudgeReplaysDto => ({
    results: listJudgeReplays(deps.state.db).map(resultOf),
    running: progress === null ? null : { ...progress },
  });

  return {
    list,
    async preview({ decision, limit }) {
      const on = await target();
      const { calls, ...counts } = sample(decision, limit);
      const models = on.ok ? await askable(decision) : [];
      return {
        decision,
        keptDays: JUDGE_INPUT_RETENTION_MS / DAY_MS,
        ...counts,
        calls: calls.length,
        account: on.ok ? on.label : null,
        unavailable: on.ok ? null : on.why,
        models: models.map((model) => ({
          id: model.id,
          name: model.name,
          maker: model.maker,
          maxUsd: modelBoundUsd(calls, model),
        })),
      };
    },
    async start({ decision, limit, makers, maxUsd }) {
      if (progress !== null) throw new ConflictError('A replay is already running');
      // Taken before the first await, so a second start can't pass the check above.
      const starting = { decision, modelsDone: 0, models: 0 };
      progress = starting;
      try {
        const on = await target();
        if (!on.ok) throw new ConflictError(on.why);
        const { calls } = sample(decision, limit);
        if (calls.length === 0)
          throw new ConflictError(
            `No logged decision of this kind from the last ${String(JUDGE_INPUT_RETENTION_MS / DAY_MS)} days has a known outcome`,
          );
        const ticked = new Set(makers);
        const models = (await askable(decision)).filter((m) => ticked.has(m.maker));
        if (models.length === 0) throw new InvalidError('None of those makers has a model to ask');
        starting.models = models.length;
        const r: Run = {
          decision,
          calls,
          account: on.id,
          key: on.key,
          maxUsd,
          spent: 0,
          reserved: 0,
        };
        run = replayAll(r, models)
          .catch((error: unknown) => {
            deps.logger.error({ err: error, decision }, 'a decision replay failed');
          })
          .finally(() => {
            progress = null;
          });
      } catch (error) {
        progress = null;
        throw error;
      }
      return list();
    },
    async stop() {
      stopped.abort();
      await run;
    },
  };
}
