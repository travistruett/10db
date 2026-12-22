import {
  BatchState,
  ConflictError,
  TaskStatus,
  WorkspaceMode,
  WorkstreamFailure,
  type BatchId,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { getBatch, getTask, getWorkstreamRow, type DbReader } from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import { ParkedNeed, type ParkedRun } from '../inbox';
import type { Logger } from '../log';
import {
  handOverStoppedRun,
  isStopDue,
  listStoppedRuns,
  readStoppedRun,
  StopState,
  type RetryOptions,
} from '../team';
import {
  diagnosisPrompt,
  nextMove,
  parseDiagnosis,
  plainDiagnosis,
  type Diagnosis,
} from './stopped-run-diagnosis';
import { readStopFacts } from './stopped-run-facts';
import { batchPlacement } from './placement';
import { isUnownedFix } from './unowned-fix';

// A run that stopped in a way another try can end (`isOursToFinish`) is 10db's to finish. The runner marks it due in
// the write that fails it, with no card. Here 10db asks why it stopped, then tries it again or parks it. Each step reads the record
// afresh, so a run the builder or an agent took on meanwhile is left to them, and a restart goes on from the record.

/** How often the runs still due are looked at again: a question or a retry that could not start. */
const SWEEP_MS = 60_000;
/** How long a due run waits for its diagnosis, or for a retry that is refused, before 10db goes on without it. */
const PATIENCE_MS = 30 * 60_000;
const QUESTION_TIMEOUT_MS = 5 * 60_000;

/** One question to the project's own account with no tool; declined while the account can't take one. */
export type StopQuestion =
  | {
      readonly kind: 'ready';
      readonly ask: (
        prompt: string,
        opts: { readonly signal?: AbortSignal; readonly timeoutMs: number },
      ) => Promise<string>;
    }
  | { readonly kind: 'declined' };

export interface StoppedRuns {
  /** Looks at every due run now and each minute. */
  start(): void;
  /** Looks at one run, which does nothing unless it is due. */
  check(id: WorkstreamId): void;
  /** Withdraws the questions under way and waits for them; their runs stay due. */
  stop(): Promise<void>;
}

/** The run can't go on whatever 10db does: its task ended or runs elsewhere, or its batch is over. */
function isOver(db: DbReader, id: WorkstreamId): boolean {
  const row = getWorkstreamRow(db, id);
  const task = getTask(db, row.taskId);
  if (task.status !== TaskStatus.Open || task.workstreamId !== id) return true;
  if (row.batchId === null) return false;
  const { state } = getBatch(db, row.batchId);
  return (
    state === BatchState.Shipped || state === BatchState.Closed || state === BatchState.Abandoned
  );
}

/**
 * What parking the run needs of the builder: nothing for now, unless something waits on it that no one else can move.
 * Files left uncommitted or in conflict in the builder's own folder are in their way, and in that of the work after it;
 * in a copy they are in nobody's. A fix for files no run owns holds every gate that failed on them.
 */
function parkedNeed(db: DbReader, id: WorkstreamId): ParkedNeed {
  const row = getWorkstreamRow(db, id);
  const inTheirFolder =
    row.batchId === null || batchPlacement(getBatch(db, row.batchId)) === WorkspaceMode.Shared;
  return (row.failureKind === WorkstreamFailure.RetryLimit && inTheirFolder) ||
    isUnownedFix(db, row.projectId, row.taskId)
    ? ParkedNeed.Clearing
    : ParkedNeed.Nothing;
}

export function createStoppedRuns(deps: {
  readonly state: StateStore;
  readonly git: Git;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly question: (projectId: ProjectId) => StopQuestion;
  /** Starts the run again; `context` is what its session is told. Throws when the run can't be retried now. */
  readonly retry: (id: WorkstreamId, options: RetryOptions) => void;
  /** Records that 10db could not finish the run, and raises its card. */
  readonly park: (id: WorkstreamId, parked: ParkedRun) => void;
  /** A batch whose stopped run was parked may ship without it now. */
  readonly parked: (batchId: BatchId) => void;
}): StoppedRuns {
  const { db } = deps.state;
  const stopping = new AbortController();
  const looking = new Map<WorkstreamId, Promise<void>>();
  /** The answer for a stop, kept while its retry is refused, so the question is asked once a stop. */
  const answers = new Map<
    WorkstreamId,
    { readonly since: string; readonly diagnosis: Diagnosis }
  >();
  let timer: Timer | null = null;

  /** The model's answer; null when the question could not be asked, or got none. */
  async function diagnose(id: WorkstreamId, prompt: string): Promise<Diagnosis | null> {
    const row = getWorkstreamRow(db, id);
    try {
      const question = deps.question(row.projectId);
      if (question.kind === 'declined') return null;
      const text = await question.ask(prompt, {
        signal: stopping.signal,
        timeoutMs: QUESTION_TIMEOUT_MS,
      });
      const diagnosis = parseDiagnosis(text);
      if (diagnosis === null)
        deps.logger.warn({ workstreamId: id }, 'the diagnosis of a stopped run could not be read');
      return diagnosis ?? plainDiagnosis(row.failureKind);
    } catch (error) {
      if (!stopping.signal.aborted)
        deps.logger.warn({ err: error, workstreamId: id }, 'a stopped run was not diagnosed');
      return null;
    }
  }

  async function look(id: WorkstreamId): Promise<void> {
    if (!isStopDue(db, id)) return;
    if (isOver(db, id)) {
      deps.state.write((ctx) => {
        handOverStoppedRun(ctx, id);
      });
      return;
    }
    // A task in a column of its own is not worked on, and its batch goes on without it.
    if (getTask(db, getWorkstreamRow(db, id).taskId).boardColumnId !== null) {
      park(id, {
        why: 'Its task was set aside before 10db could try it again.',
        needs: ParkedNeed.Nothing,
      });
      return;
    }
    const since = readStoppedRun(db, id)?.since ?? '';
    const waited = deps.clock.now().getTime() - Date.parse(since) >= PATIENCE_MS;
    const facts = await readStopFacts({ db, git: deps.git, logger: deps.logger }, id);
    const known = answers.get(id);
    const diagnosis =
      known?.since === since ? known.diagnosis : await diagnose(id, diagnosisPrompt(facts));
    if (stopping.signal.aborted) return;
    // The next look asks again.
    if (diagnosis === null && !waited) return;
    const run = readStoppedRun(db, id);
    if (run?.since !== since || !isStopDue(db, id) || isOver(db, id)) return;
    const next = nextMove({
      tries: run.tries.length,
      diagnosis: diagnosis ?? plainDiagnosis(getWorkstreamRow(db, id).failureKind),
      elsewhere: facts.elsewhere,
    });
    if (next.do === 'park') {
      park(id, { why: next.why, needs: next.quiet ? parkedNeed(db, id) : ParkedNeed.Answer });
      return;
    }
    try {
      deps.retry(id, { context: next.note, own: { move: next.move, why: next.why } });
      answers.delete(id);
      deps.logger.info({ workstreamId: id, move: next.move, why: next.why }, 'trying a run again');
    } catch (error) {
      deps.logger.warn({ err: error, workstreamId: id }, 'could not try a stopped run again');
      if (diagnosis !== null) answers.set(id, { since, diagnosis });
      if (waited)
        park(id, {
          why: error instanceof ConflictError ? error.message : next.why,
          needs: ParkedNeed.Clearing,
        });
    }
  }

  function park(id: WorkstreamId, parked: ParkedRun): void {
    answers.delete(id);
    deps.park(id, parked);
    deps.logger.info({ workstreamId: id, why: parked.why }, 'could not finish a stopped run');
    const { batchId } = getWorkstreamRow(db, id);
    if (batchId !== null) deps.parked(batchId);
  }

  function check(id: WorkstreamId): void {
    if (stopping.signal.aborted || looking.has(id)) return;
    const looked = Promise.resolve()
      .then(() => look(id))
      .catch((error: unknown) => {
        deps.logger.warn({ err: error, workstreamId: id }, 'could not look at a stopped run');
      })
      .finally(() => {
        looking.delete(id);
      });
    looking.set(id, looked);
  }

  function sweep(): void {
    try {
      for (const { id, run } of listStoppedRuns(db)) if (run.state === StopState.Due) check(id);
    } catch (error) {
      deps.logger.warn({ err: error }, 'could not read the stopped runs');
    }
    timer = deps.clock.setTimeout(sweep, SWEEP_MS);
  }

  return {
    start() {
      if (timer === null && !stopping.signal.aborted) sweep();
    },
    check,
    async stop() {
      stopping.abort();
      timer?.cancel();
      timer = null;
      await Promise.all(looking.values());
    },
  };
}
