import {
  blockingFindings,
  classesBeingFixed,
  isMissedInstance,
  joinsFix,
  nonBlockingFindings,
  REVIEW_ROLES,
  reviewRound,
  RIGORS,
  StepRole,
  Verdict,
  type NightReportReviewRound,
  type NightReportReviewRounds,
  type Rigor,
  type StepResult,
  type TaskId,
} from '@10db/contracts';
import {
  readReviewedRuns,
  setAppSetting,
  type DbReader,
  type ReviewedRun,
  type WriteContext,
} from '@10db/db';
import {
  DEFAULT_PROCESS,
  MOST_REVIEW_ROUNDS,
  SIZED_ROUNDS_SETTING_KEY,
  type SizedRounds,
} from '../routing';

/** How many of the tasks reviewed last are counted. */
const TASKS = 50;
/** The roles that judge built work: their verdicts pick the tasks and size the rounds. A plan review judges a plan. */
const WORK_ROLES: readonly StepRole[] = [StepRole.Review, StepRole.Qa];
/** Rounds from this one up share a row. */
const LAST_ROUND_ROW = 4;
/** How many reviews must have gone past the limit before their outcomes say anything. */
const ENOUGH_PAST_THE_LIMIT = 5;

interface Round {
  readonly number: number;
  readonly result: StepResult;
  /** The classes the verdicts before this one sent back. */
  readonly fixing: ReadonlySet<string>;
}

/** One task's verdicts from one reviewing role, across its runs, oldest first. */
interface Reviewed {
  readonly taskId: TaskId;
  readonly role: StepRole;
  readonly rigor: Rigor;
  readonly rounds: readonly Round[];
}

function reviewedBy(runs: readonly ReviewedRun[]): Reviewed[] {
  const found = new Map<
    string,
    Omit<Reviewed, 'rounds'> & { readonly results: Map<string, StepResult> }
  >();
  for (const run of runs)
    for (const step of run.steps) {
      if (!REVIEW_ROLES.includes(step.role)) continue;
      for (const result of [...step.earlier, ...(step.result ? [step.result] : [])]) {
        if (result.verdict === null) continue;
        const key = `${run.taskId} ${step.role}`;
        const unit = found.get(key) ?? {
          taskId: run.taskId,
          role: step.role,
          rigor: run.rigor,
          results: new Map<string, StepResult>(),
        };
        found.set(key, unit);
        // Keyed by session and time, so a result a later run carried over counts once.
        unit.results.set(`${result.sessionId} ${result.at}`, result);
      }
    }
  return [...found.values()].map(({ results, ...unit }) => {
    const ordered = [...results.values()].sort((a, b) => a.at.localeCompare(b.at));
    return {
      ...unit,
      rounds: ordered.map((result, i) => ({
        number: reviewRound({ earlier: ordered.slice(0, i) }),
        result,
        fixing: classesBeingFixed(ordered.slice(0, i)),
      })),
    };
  });
}

/** Blockers by what the reviewer said of each; one it said nothing of is unclassified. */
function origins(rounds: readonly Round[]) {
  const counts = { repeat: 0, fromFix: 0, newRisk: 0, missed: 0, unclassified: 0 };
  for (const { result, fixing } of rounds)
    for (const finding of blockingFindings(result)) {
      if (finding.earlier !== null) counts.repeat += 1;
      else if (finding.fromFix) counts.fromFix += 1;
      else if (finding.newRisk !== null) counts.newRisk += 1;
      else if (isMissedInstance(finding, fixing)) counts.missed += 1;
      else counts.unclassified += 1;
    }
  return counts;
}

function roundRows(units: readonly Reviewed[]): NightReportReviewRound[] {
  return REVIEW_ROLES.flatMap((role) =>
    RIGORS.flatMap((rigor) => {
      const of = units.filter((unit) => unit.role === role && unit.rigor === rigor);
      return Array.from({ length: LAST_ROUND_ROW }, (_, i) => i + 1).flatMap((round) => {
        const inRow = (r: Round): boolean => Math.min(r.number, LAST_ROUND_ROW) === round;
        const rounds = of.flatMap((unit) => unit.rounds.filter(inRow));
        const results = rounds.map((r) => r.result);
        if (results.length === 0) return [];
        const last = of.flatMap((unit) => unit.rounds.slice(-1).filter(inRow));
        const rejected = (r: StepResult): boolean => r.verdict === Verdict.Reject;
        return [
          {
            role,
            rigor,
            round,
            verdicts: results.length,
            rejections: results.filter(rejected).length,
            blocking: results.flatMap(blockingFindings).length,
            nonBlocking: results.flatMap(nonBlockingFindings).length,
            stopped: last.length,
            endedRejected: last.filter((r) => rejected(r.result)).length,
            ...origins(round === 1 ? [] : rounds),
          },
        ];
      });
    }),
  );
}

/**
 * A rigor gets one more default round only where its reviews past the shipped limit (a retry, 10db's own or the
 * builder's, gave the extra round) mostly then approved, and the rejection at the limit was mostly about
 * earlier findings, their classes' missed instances or breakage from the fix. Measured at the shipped default,
 * so a raise does not move its own bar.
 */
export function sizeReviewRounds(runs: readonly ReviewedRun[]): SizedRounds {
  const units = reviewedBy(runs).filter((unit) => WORK_ROLES.includes(unit.role));
  const sized: SizedRounds = {};
  for (const rigor of RIGORS) {
    const limit = DEFAULT_PROCESS[rigor].reviewRounds;
    // The rejection that would have failed the run, with the verdict that came after it all the same.
    const past = units
      .filter((unit) => unit.rigor === rigor)
      .flatMap((unit) =>
        unit.rounds.flatMap((round, i) => {
          const { number, result } = round;
          const next = unit.rounds[i + 1]?.result;
          // A rejection that joined a fix used no round, so it is not the one that hit the limit.
          const joined = joinsFix(
            result,
            unit.rounds.slice(0, i).map((r) => r.result),
          );
          return number === limit + 1 && result.verdict === Verdict.Reject && !joined && next
            ? [{ rejected: round, next }]
            : [];
        }),
      );
    const approved = past.filter((c) => c.next.verdict === Verdict.Approve).length;
    const blockers = past.flatMap((c) => blockingFindings(c.rejected.result));
    const { repeat, fromFix, missed } = origins(past.map((c) => c.rejected));
    if (
      limit < MOST_REVIEW_ROUNDS &&
      past.length >= ENOUGH_PAST_THE_LIMIT &&
      approved * 2 > past.length &&
      (repeat + fromFix + missed) * 2 > blockers.length
    )
      sized[rigor] = limit + 1;
  }
  return sized;
}

const lastReviewed = (db: DbReader): ReviewedRun[] =>
  readReviewedRuns(db, { roles: WORK_ROLES, limit: TASKS });

/** The night report's review rounds: counts only, no titles or finding text. */
export function readReviewRoundsReport(db: DbReader): NightReportReviewRounds {
  const runs = lastReviewed(db);
  const sized = sizeReviewRounds(runs);
  return {
    tasks: new Set(runs.map((run) => run.taskId)).size,
    rows: roundRows(reviewedBy(runs)),
    raised: RIGORS.flatMap((rigor) => {
      const reviewRounds = sized[rigor];
      return reviewRounds === undefined ? [] : [{ rigor, reviewRounds }];
    }),
  };
}

/** Stores the default review rounds the runs support now; the playbook reads them under any row of its own. */
export function applyReviewRoundsSizing(store: {
  readonly db: DbReader;
  readonly write: (fn: (ctx: WriteContext) => void) => unknown;
}): SizedRounds {
  const sized = sizeReviewRounds(lastReviewed(store.db));
  store.write((ctx) => {
    setAppSetting(ctx, SIZED_ROUNDS_SETTING_KEY, sized);
  });
  return sized;
}
