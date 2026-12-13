import {
  JudgeDecision,
  JudgeOutcome,
  mintId,
  type InboxItemId,
  type JudgeCallDto,
  type JudgeCallsPageDto,
  type JudgeCallId,
  type ProjectId,
  type ReplayQuestion,
  type TaskId,
  type TrustPrecedentId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  ne,
  notInArray,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import { batchesInCopy } from './batch-copy';
import type { DbReader, WriteContext } from './store';

export interface JudgeCallInput {
  readonly decision: JudgeDecision;
  readonly model: string;
  /** What 10db built from the task for the model to read. */
  readonly state: string;
  readonly question: string;
  readonly answer: string | null;
  readonly confidence: number | null;
  /** Each yes/no question's probability of yes; absent for a choice. */
  readonly probabilities?: Readonly<Record<string, number>> | null;
  readonly outcome: JudgeOutcome;
  /** The whole wait, over every try. */
  readonly latencyMs: number | null;
  /** How many tries the call took; one when absent. */
  readonly attempts?: number;
  readonly costUsd: number | null;
  readonly workstreamId: WorkstreamId | null;
  readonly taskId: TaskId | null;
  /** The precedent that allowed the call; only on a reading by precedent. */
  readonly precedentId?: TrustPrecedentId | null;
  /** The program the shell call runs (`trust/program-key.ts`). */
  readonly programKey?: string | null;
  /** The question as asked, for a decision a replay can score. */
  readonly asked?: ReplayQuestion | null;
  /** The Inbox item the question was about. */
  readonly subject?: InboxItemId | null;
}

/** A logged call that still holds what it sent, so it can be asked again. */
export interface ReplayableCall {
  readonly id: JudgeCallId;
  readonly state: string;
  readonly asked: ReplayQuestion;
  readonly answer: string | null;
  readonly outcome: JudgeOutcome;
  readonly subject: InboxItemId | null;
}

/**
 * A call that still holds its question and input and was made at or after `keptSince` (an ISO time). The prune
 * (`clearJudgeCallInputsBefore`) clears what is older than its cutoff, so a call made at that exact instant stays;
 * it runs only daily, so the time is checked here too.
 */
const replayable = (keptSince: string): SQL | undefined =>
  and(
    isNotNull(schema.judgeCalls.asked),
    ne(schema.judgeCalls.state, JUDGE_INPUT_CLEARED),
    gte(schema.judgeCalls.createdAt, keptSince),
  );

/** The decision's calls made at or after `keptSince` that can be asked again, newest first. */
export function listReplayableCalls(
  db: DbReader,
  decision: JudgeDecision,
  keptSince: string,
): ReplayableCall[] {
  return db
    .select({
      id: schema.judgeCalls.id,
      state: schema.judgeCalls.state,
      asked: schema.judgeCalls.asked,
      answer: schema.judgeCalls.answer,
      outcome: schema.judgeCalls.outcome,
      subject: schema.judgeCalls.subject,
    })
    .from(schema.judgeCalls)
    .where(and(eq(schema.judgeCalls.decision, decision), replayable(keptSince)))
    .orderBy(desc(schema.judgeCalls.createdAt), desc(schema.judgeCalls.id))
    .all()
    .flatMap((row) => (row.asked === null ? [] : [{ ...row, asked: row.asked }]));
}

/** Whether the call can still be asked again: checked before each send, since time passes during a run. */
export function isReplayable(db: DbReader, id: JudgeCallId, keptSince: string): boolean {
  return (
    db
      .select({ id: schema.judgeCalls.id })
      .from(schema.judgeCalls)
      .where(and(eq(schema.judgeCalls.id, id), replayable(keptSince)))
      .get() !== undefined
  );
}

/** The builder chose other people than 10db routed this item's question to: that routing was wrong. */
export function overrideRouteCalls(ctx: WriteContext, subject: InboxItemId): void {
  ctx.tx
    .update(schema.judgeCalls)
    .set({ outcome: JudgeOutcome.Overridden })
    .where(
      and(
        eq(schema.judgeCalls.subject, subject),
        eq(schema.judgeCalls.decision, JudgeDecision.QuestionRoute),
        eq(schema.judgeCalls.outcome, JudgeOutcome.Acted),
      ),
    )
    .run();
}

/** Logs one call and answers its id, so the decision that acts on it can record what it did. */
export function insertJudgeCall(ctx: WriteContext, input: JudgeCallInput): JudgeCallId {
  const id = mintId('JudgeCall');
  ctx.tx
    .insert(schema.judgeCalls)
    .values({
      id,
      ...input,
      precedentId: input.precedentId ?? null,
      programKey: input.programKey ?? null,
      createdAt: ctx.now,
    })
    .run();
  return id;
}

/** Replaces the outcome of a logged call with the one the decision reached (`acted` or `below_floor`). */
export function recordJudgeOutcome(
  ctx: WriteContext,
  callId: JudgeCallId,
  outcome: JudgeOutcome,
): void {
  ctx.tx.update(schema.judgeCalls).set({ outcome }).where(eq(schema.judgeCalls.id, callId)).run();
}

/** Names the task a call's answer made, for a call asked before the task existed. */
export function recordJudgeCallTask(ctx: WriteContext, callId: JudgeCallId, taskId: TaskId): void {
  ctx.tx.update(schema.judgeCalls).set({ taskId }).where(eq(schema.judgeCalls.id, callId)).run();
}

/**
 * Whether a logged call said no to `label`: it answered `no`, or, asked about several labels at once, gave this one
 * a probability of yes under a half. False for a call with no answer or one that does not exist.
 */
export function judgeCallSaidNo(db: DbReader, callId: JudgeCallId, label: string): boolean {
  const row = db
    .select({ answer: schema.judgeCalls.answer, probabilities: schema.judgeCalls.probabilities })
    .from(schema.judgeCalls)
    .where(eq(schema.judgeCalls.id, callId))
    .get();
  const yes = row?.probabilities?.[label];
  return yes === undefined ? row?.answer === 'no' : yes < 0.5;
}

/** The most recent calls, newest first. The state sent is left out: it is task text and a diff. */
export function listJudgeCalls(db: DbReader, limit: number): JudgeCallDto[] {
  return pageJudgeCalls(db, { limit, offset: 0 }).calls;
}

/** One page of the call log, newest first, with every call the filters match counted in `total`. */
export function pageJudgeCalls(
  db: DbReader,
  q: {
    readonly limit: number;
    readonly offset: number;
    readonly decision?: JudgeDecision | undefined;
    readonly outcome?: JudgeOutcome | undefined;
  },
): JudgeCallsPageDto {
  const filters: SQL[] = [];
  if (q.decision !== undefined) filters.push(eq(schema.judgeCalls.decision, q.decision));
  if (q.outcome !== undefined) filters.push(eq(schema.judgeCalls.outcome, q.outcome));
  const where = filters.length > 0 ? and(...filters) : undefined;
  const calls = db
    .select({
      id: schema.judgeCalls.id,
      decision: schema.judgeCalls.decision,
      model: schema.judgeCalls.model,
      question: schema.judgeCalls.question,
      answer: schema.judgeCalls.answer,
      confidence: schema.judgeCalls.confidence,
      probabilities: schema.judgeCalls.probabilities,
      outcome: schema.judgeCalls.outcome,
      latencyMs: schema.judgeCalls.latencyMs,
      attempts: schema.judgeCalls.attempts,
      costUsd: schema.judgeCalls.costUsd,
      workstreamId: schema.judgeCalls.workstreamId,
      taskId: schema.judgeCalls.taskId,
      precedentId: schema.judgeCalls.precedentId,
      programKey: schema.judgeCalls.programKey,
      createdAt: schema.judgeCalls.createdAt,
    })
    .from(schema.judgeCalls)
    .where(where)
    .orderBy(desc(schema.judgeCalls.createdAt), desc(schema.judgeCalls.id))
    .limit(q.limit)
    .offset(q.offset)
    .all();
  const total = db.select({ n: count() }).from(schema.judgeCalls).where(where).get()?.n ?? 0;
  return { calls, total };
}

/** The part of a limits call's logged state that names the call: `call.input`, the tool's input. */
const LoggedCall = z.object({ call: z.object({ input: z.unknown() }) });

/**
 * The call a limits row judged, read out of its logged state: a shell call's command, else the tool's input as
 * JSON; null when the state can't be read or names no input.
 */
export function commandOfState(state: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(state);
  } catch {
    return null;
  }
  const logged = LoggedCall.safeParse(parsed);
  if (!logged.success) return null;
  const input = logged.data.call.input;
  if (input === null || input === undefined) return null;
  const command = z.object({ command: z.string() }).safeParse(input);
  return command.success ? command.data.command : JSON.stringify(input);
}

/** A limits call of 10db's judge that wasn't sure, with the program it ran and the run it came from. */
export interface UnclearCall {
  readonly id: JudgeCallId;
  readonly programKey: string;
  /** The call's command, or its input as JSON; null when the logged state can't be read. */
  readonly command: string | null;
  readonly probabilities: Readonly<Record<string, number>> | null;
  readonly workstreamId: WorkstreamId;
  readonly taskId: TaskId;
  /** The run was in a separate copy. */
  readonly inCopy: boolean;
  readonly createdAt: string;
}

/**
 * The project's limits calls answered `unsure` (the answer `logged` in `trust/crosses-limit.ts` gives an unclear
 * reading) since `since`, each with a program key, oldest first. A call is the project's through its run.
 */
export function listUnclearLimitCalls(
  db: DbReader,
  projectId: ProjectId,
  since: string,
): UnclearCall[] {
  const inCopy = batchesInCopy(db);
  return db
    .select({
      id: schema.judgeCalls.id,
      programKey: schema.judgeCalls.programKey,
      state: schema.judgeCalls.state,
      probabilities: schema.judgeCalls.probabilities,
      workstreamId: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      batchId: schema.workstreams.batchId,
      createdAt: schema.judgeCalls.createdAt,
    })
    .from(schema.judgeCalls)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.judgeCalls.workstreamId))
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        eq(schema.judgeCalls.decision, JudgeDecision.CrossesLimit),
        eq(schema.judgeCalls.answer, 'unsure'),
        isNotNull(schema.judgeCalls.programKey),
        gte(schema.judgeCalls.createdAt, since),
      ),
    )
    .orderBy(asc(schema.judgeCalls.createdAt), asc(schema.judgeCalls.id))
    .all()
    .flatMap((row) =>
      row.programKey === null
        ? []
        : [
            {
              id: row.id,
              programKey: row.programKey,
              command: commandOfState(row.state),
              probabilities: row.probabilities,
              workstreamId: row.workstreamId,
              taskId: row.taskId,
              inCopy: inCopy(row.batchId),
              createdAt: row.createdAt,
            },
          ],
    );
}

/** A call of a kind a precedent covers that a limit stopped while the same reading found the precedent applying. */
export interface PrecedentStop {
  /** The call's command, or its input as JSON; null when the logged state can't be read. */
  readonly call: string | null;
  /** The limit the call was stopped at (the row's answer). */
  readonly limit: string;
  readonly at: string;
}

/** Rows read before the precedent filter, so the few that matter are found among a busy key's calls. */
const STOP_SCAN_MAX = 200;

/**
 * The project's calls of a program key since `since` that a limit stopped, newest first, up to `max`, among the
 * rows that were asked whether a precedent applies: those a precedent's conflicts counted. A call is the
 * project's through its run.
 */
export function listPrecedentStops(
  db: DbReader,
  projectId: ProjectId,
  programKey: string,
  since: string,
  max: number,
): PrecedentStop[] {
  return db
    .select({
      state: schema.judgeCalls.state,
      answer: schema.judgeCalls.answer,
      probabilities: schema.judgeCalls.probabilities,
      createdAt: schema.judgeCalls.createdAt,
    })
    .from(schema.judgeCalls)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.judgeCalls.workstreamId))
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        inArray(schema.judgeCalls.decision, [
          JudgeDecision.CrossesLimit,
          JudgeDecision.CrossesLimitSecond,
        ]),
        eq(schema.judgeCalls.programKey, programKey),
        isNotNull(schema.judgeCalls.answer),
        notInArray(schema.judgeCalls.answer, ['allow', 'unsure']),
        gte(schema.judgeCalls.createdAt, since),
      ),
    )
    .orderBy(desc(schema.judgeCalls.createdAt), desc(schema.judgeCalls.id))
    .limit(STOP_SCAN_MAX)
    .all()
    .filter((row) => row.probabilities !== null && 'precedent_applies' in row.probabilities)
    .slice(0, max)
    .flatMap((row) =>
      row.answer === null
        ? []
        : [{ call: commandOfState(row.state), limit: row.answer, at: row.createdAt }],
    );
}

/**
 * What a call's stored input reads once it is cleared. A call's input is never empty, so this tells a cleared
 * one apart; every reader of `state` takes it as a call whose input is gone.
 */
export const JUDGE_INPUT_CLEARED = '';

/** What a run of `clearJudgeCallInputsBefore` carries from one batch to the next. */
export interface JudgeClearProgress {
  /** Calls cleared in the batch. */
  readonly cleared: number;
  /** The creation time of the newest call cleared so far in the run; pass it to the next batch. */
  readonly after: string | null;
}

/**
 * Clears the stored input (`state` and `asked`) of up to `limit` calls made before `cutoff` (an ISO time), oldest first,
 * and answers how many. The rest of each row stays. A call already cleared is not counted again.
 *
 * `after` is the previous batch's answer: the walk starts at that creation time instead of the oldest row, so
 * the rows an earlier batch cleared are passed once per run, not once per batch (the index is on `created_at`
 * and `state` is tested row by row). Calls made at that same instant are still considered.
 */
export function clearJudgeCallInputsBefore(
  ctx: WriteContext,
  cutoff: string,
  limit: number,
  after: string | null = null,
): JudgeClearProgress {
  const batch = ctx.tx
    .select({ id: schema.judgeCalls.id, createdAt: schema.judgeCalls.createdAt })
    .from(schema.judgeCalls)
    .where(
      and(
        lt(schema.judgeCalls.createdAt, cutoff),
        after === null ? undefined : gte(schema.judgeCalls.createdAt, after),
        ne(schema.judgeCalls.state, JUDGE_INPUT_CLEARED),
      ),
    )
    .orderBy(asc(schema.judgeCalls.createdAt))
    .limit(limit)
    .all();
  if (batch.length === 0) return { cleared: 0, after };
  const cleared = ctx.tx
    .update(schema.judgeCalls)
    .set({ state: JUDGE_INPUT_CLEARED, asked: null })
    .where(
      inArray(
        schema.judgeCalls.id,
        batch.map((row) => row.id),
      ),
    )
    .run().changes;
  return { cleared, after: batch[batch.length - 1]?.createdAt ?? after };
}

/** Deletes up to `limit` calls made before `cutoff` (an ISO time), oldest first, and answers how many. */
export function deleteJudgeCallsBefore(ctx: WriteContext, cutoff: string, limit: number): number {
  return ctx.tx
    .delete(schema.judgeCalls)
    .where(
      inArray(
        schema.judgeCalls.id,
        ctx.tx
          .select({ id: schema.judgeCalls.id })
          .from(schema.judgeCalls)
          .where(lt(schema.judgeCalls.createdAt, cutoff))
          .orderBy(asc(schema.judgeCalls.createdAt))
          .limit(limit),
      ),
    )
    .run().changes;
}
