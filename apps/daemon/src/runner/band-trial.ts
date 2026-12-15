import {
  advanceBandTrial,
  BAND_ARMS,
  bandTrialView,
  BAND_TRIAL_LOOKS,
  KnowledgeScope,
  sendsBack,
  SourceKind,
  StepRole,
  type ArmEvidence,
  type BandArmName,
  type BandTrialState,
  type BandTrialView,
  type TrialEvidence,
} from '@10db/contracts';
import {
  getBandTrial,
  insertDecision,
  insertSource,
  listFinishedBandTasks,
  setBandTrial,
  type DbReader,
  type FinishedBandTask,
  type BandSpend,
} from '@10db/db';
import { weightedTokens } from '../accounts';
import type { StateStore } from '../events';
import { CardTier, postNotice } from '../inbox';
import type { Logger } from '../log';

/** How often the weights are worked out again. */
export const BAND_TRIAL_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

const weighted = (spend: BandSpend): number =>
  weightedTokens({
    uncachedInputTokens: spend.uncachedInputTokens,
    cacheWriteTokens: spend.cacheWriteTokens,
    cachedTokens: spend.cacheReadTokens,
    outputTokens: spend.outputTokens,
  });

/**
 * Whether the task's first review verdict sent nothing back; null with no verdict. A later send-back
 * moves the first verdict into `earlier`, so the oldest result is read, not the latest.
 */
function firstPass(task: FinishedBandTask): boolean | null {
  const review = task.steps.find((s) => s.role === StepRole.Review);
  if (!review) return null;
  const first = [...review.earlier, ...(review.result ? [review.result] : [])].find(
    (r) => r.verdict !== null,
  );
  return first === undefined ? null : !sendsBack(first);
}

/** What each arm's finished tasks that crossed the first line showed. */
export function trialEvidence(tasks: readonly FinishedBandTask[]): TrialEvidence {
  const empty = (): { crossed: number; costs: number[]; reviewed: number; passed: number } => ({
    crossed: 0,
    costs: [],
    reviewed: 0,
    passed: 0,
  });
  const arms: Record<BandArmName, ReturnType<typeof empty>> = {
    control: empty(),
    a: empty(),
    c: empty(),
  };
  for (const task of tasks) {
    if (task.spentAtCrossing === null) continue;
    const acc = arms[task.arm];
    acc.crossed += 1;
    acc.costs.push(Math.max(0, weighted(task.spent) - weighted(task.spentAtCrossing)));
    const pass = firstPass(task);
    if (pass === null) continue;
    acc.reviewed += 1;
    if (pass) acc.passed += 1;
  }
  const done = (a: ReturnType<typeof empty>): ArmEvidence => ({
    crossed: a.crossed,
    costs: a.costs,
    reviewed: a.reviewed,
    firstPass: a.passed,
  });
  return { control: done(arms.control), a: done(arms.a), c: done(arms.c) };
}

const percent = (x: number): string => `${String(Math.round(x * 100))}%`;
const tokens = (n: number): string => `${String(Math.round(n / 1000))}k`;

/** The Knowledge decision's words for a declared arm: the band and the evidence it was declared on. */
function declaration(
  arm: BandArmName,
  evidence: TrialEvidence,
  looks: BandTrialState['looks'],
): { question: string; choice: string; rationale: string } {
  const line = BAND_ARMS[arm];
  const row = (name: BandArmName): string => {
    const e = evidence[name];
    const mean = e.costs.length === 0 ? 0 : e.costs.reduce((a, b) => a + b, 0) / e.costs.length;
    const rate = e.reviewed === 0 ? 'no review yet' : percent(e.firstPass / e.reviewed);
    return `${name}: ${String(e.crossed)} finished tasks that crossed 200k, ${tokens(mean)} weighted tokens each after the crossing, first-pass review ${rate}`;
  };
  return {
    question: 'Which handoff band should a project that has tuned nothing run?',
    choice: `The ${arm} band: soft ${tokens(line.soft)}, firm ${tokens(line.firm)}, stop ${tokens(line.stop)}.`,
    rationale: [
      `Declared by the trial at look ${String(Math.max(looks.a, looks.c))} of ${String(BAND_TRIAL_LOOKS.length)}: it cost less per finished task than the control with high confidence, and its first-pass review rate is within 10 points of the control's.`,
      ...(['control', 'a', 'c'] as const).map(row),
      'Every new task on a learning project now runs this band.',
    ].join('\n'),
  };
}

export interface BandTrialReviewDeps {
  readonly state: StateStore;
  readonly logger: Logger;
  readonly random?: () => number;
}

export interface BandTrialReview {
  /** Works the weights out again from the finished tasks, and declares an arm when a look decides. */
  run(): void;
  /** What Settings › Lanes shows. */
  view(db: DbReader): BandTrialView;
  start(): void;
  stop(): void;
}

/**
 * The weekly review of the handoff band trial. It reads the tasks that finished on each arm, lets
 * `advanceBandTrial` set the weights, harm and looks, and when an arm is declared writes one Knowledge
 * decision with its evidence and posts one notice, in the same write as the state, so a declaration is
 * made once. No decision file is written: the decision is a row.
 */
export function createBandTrialReview(deps: BandTrialReviewDeps): BandTrialReview {
  const random = deps.random ?? Math.random;
  let timer: NodeJS.Timeout | null = null;

  const run = (): void => {
    try {
      const previous = getBandTrial(deps.state.db);
      const evidence = trialEvidence(listFinishedBandTasks(deps.state.db));
      const next = advanceBandTrial(previous, evidence, random);
      deps.state.write((ctx) => {
        setBandTrial(ctx, next);
        if (previous.declared !== null || next.declared === null) return;
        const words = declaration(next.declared, evidence, next.looks);
        insertDecision(ctx, {
          projectId: null,
          ...words,
          decidedBy: '10db',
          scope: KnowledgeScope.You,
          area: 'handoff',
          sourceId: insertSource(ctx, SourceKind.Daemon, { trial: 'handoff-band' }),
        });
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId: null,
          taskId: null,
          key: 'handoff-band-declared',
          tone: 'info',
          line: `The ${next.declared} handoff band won the trial`,
          body: `${words.choice} The evidence is in Knowledge, under the decision "${words.question}". New tasks on a learning project run it from now on.`,
        });
      });
    } catch (error) {
      deps.logger.warn({ err: error }, 'could not review the handoff band trial');
    }
  };

  return {
    run,
    view: (db) => bandTrialView(getBandTrial(db), trialEvidence(listFinishedBandTasks(db))),
    start() {
      if (timer !== null) return;
      timer = setInterval(run, BAND_TRIAL_EVERY_MS);
      timer.unref();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}
