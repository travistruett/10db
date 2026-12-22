import { WorkstreamState, type NightReportStoppedRuns } from '@10db/contracts';
import {
  countDecisions,
  countFinishedTasks,
  getWorkstreamRow,
  listSessions,
  type DbReader,
} from '@10db/db';
import { listStoppedRuns, StopState, type StoppedRun } from '../team';

const WINDOW_MS = 14 * 24 * 60 * 60_000;

type Outcome = 'finished' | 'could_not_finish' | 'taken_over' | 'going';

/** What became of a stopped run. Anyone else's hand on it counts against 10db, whoever finished it in the end. */
function outcomeOf(run: StoppedRun, state: string): Outcome {
  if (run.helped || state === WorkstreamState.Cancelled) return 'taken_over';
  if (run.state === StopState.Parked) return 'could_not_finish';
  if (run.state !== StopState.Trying) return 'going';
  if (state === WorkstreamState.Done) return 'finished';
  // A try that failed some other way has its own card, so 10db did not finish it either.
  return state === WorkstreamState.Failed ? 'could_not_finish' : 'going';
}

/** How 10db did at finishing the runs that stopped in the last two weeks, and what they asked of the builder: counts only. */
export function readStoppedRunsReport(db: DbReader, now: Date): NightReportStoppedRuns {
  const since = new Date(now.getTime() - WINDOW_MS).toISOString();
  const runs = listStoppedRuns(db)
    .filter(({ run }) => run.firstStoppedAt >= since)
    .map(({ id, run }) => ({ id, run, outcome: outcomeOf(run, getWorkstreamRow(db, id).state) }));
  const count = (outcome: Outcome): number => runs.filter((r) => r.outcome === outcome).length;
  const finished = runs.filter((r) => r.outcome === 'finished');
  const spent = runs.flatMap(({ id, run }) => {
    const first = run.tries[0];
    return first === undefined ? [] : listSessions(db, id).slice(first.sessions);
  });
  const parked = runs
    .filter((r) => r.outcome === 'could_not_finish')
    .map((r) => r.run.since)
    .sort();
  return {
    since,
    stopped: runs.length,
    finishedFirstTry: finished.filter((r) => r.run.tries.length === 1).length,
    finishedLater: finished.filter((r) => r.run.tries.length > 1).length,
    couldNotFinish: parked.length,
    oldestUnfinishedAt: parked[0] ?? null,
    takenOver: count('taken_over'),
    going: count('going'),
    sessions: spent.length,
    minutes: Math.round(
      spent.reduce(
        (sum, s) =>
          sum + Math.max(0, Date.parse(s.endedAt ?? now.toISOString()) - Date.parse(s.startedAt)),
        0,
      ) / 60_000,
    ),
    tasksFinished: countFinishedTasks(db, since),
    decisions: countDecisions(db, since),
  };
}
