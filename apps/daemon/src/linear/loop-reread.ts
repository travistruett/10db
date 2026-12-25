import type { TaskId, WorkstreamId } from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getTask,
  getWorkstreamRow,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { settleLandedRuns } from '../acceptance';
import { CardTier, postNotice } from '../inbox';
import type { RereadOutcome } from '../runner';
import { linkHolderOf, queueIssueCheck } from './loop';

// A loop run that landed with no usable acceptance read keeps its Linear issue at review, so the read is tried
// again: hourly at first, then less often, for as long as the landing is within the sweep's window. A read that
// finally succeeds goes through the sweep (fix tasks for what is not met) and then the issue's check, so a run that
// is verified moves its issue on, in that order (read, settleLandedRuns, queueIssueCheck), so the check sees the
// fix tasks the read filed. A miss (`not_ready`, `unreachable`) keeps `{ tries, nextAt }` in the app setting
// `loop-reread.<run>` and refreshes one Inbox notice keyed `unread:<run>`; `not_needed` clears the setting.

const HOUR_MS = 60 * 60_000;

/** How long after the first miss, second miss and every later miss the run is tried again. */
const RETRY_AFTER_MS = { first: HOUR_MS, second: 6 * HOUR_MS, later: 24 * HOUR_MS } as const;

/** The app setting that holds one run's tries and its next time. */
const rereadKey = (id: WorkstreamId): string => `loop-reread.${id}`;

const RereadState = z.strictObject({ tries: z.number().int().min(1), nextAt: z.iso.datetime() });
type RereadState = z.infer<typeof RereadState>;

/** How long to wait after the `tries`th miss in a row: 1 hour after the first, 6 after the second, then a day. */
function nextTryAfter(tries: number): number {
  if (tries <= 1) return RETRY_AFTER_MS.first;
  return tries === 2 ? RETRY_AFTER_MS.second : RETRY_AFTER_MS.later;
}

/** The kept state of a run; none when it has no row or the row can't be read, which starts it over. */
function stateOf(db: DbReader, id: WorkstreamId): RereadState | null {
  const parsed = RereadState.safeParse(getAppSetting(db, rereadKey(id)));
  return parsed.success ? parsed.data : null;
}

/** What the notice says went wrong, in the builder's terms. */
const REASON: Readonly<Record<'not_ready' | 'unreachable', string>> = {
  not_ready: 'The judge is off or has no account.',
  unreachable: "The change's commits can no longer be read.",
};

const nextTryText = (at: Date): string =>
  at.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

export interface RereadLoopDeps {
  readonly state: {
    readonly db: DbReader;
    write<T>(fn: (ctx: WriteContext) => T): T;
  };
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
  readonly nowMs: number;
  readonly ids: readonly WorkstreamId[];
  readonly signal: AbortSignal;
  /** The runner, as far as this pass uses it. */
  readonly runner: {
    rereadAcceptance(id: WorkstreamId, signal: AbortSignal): Promise<RereadOutcome>;
  };
  /** Called with an issue's link holder once its status check is queued, so the reporter picks it up. */
  readonly onQueued?: (holder: TaskId) => void;
}

/** What one pass did, by outcome. */
export interface RereadLoopResult {
  readonly read: number;
  readonly missed: number;
  readonly waiting: number;
}

/** Records a miss: one more try, the next time, and the notice that says why and when. */
function recordMiss(
  deps: RereadLoopDeps,
  id: WorkstreamId,
  outcome: 'not_ready' | 'unreachable',
): void {
  deps.state.write((ctx) => {
    const tries = (stateOf(ctx.tx, id)?.tries ?? 0) + 1;
    const next = new Date(deps.nowMs + nextTryAfter(tries));
    setAppSetting(ctx, rereadKey(id), { tries, nextAt: next.toISOString() });
    const row = getWorkstreamRow(ctx.tx, id);
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId: row.projectId,
      taskId: row.taskId,
      key: `unread:${id}`,
      tone: 'info',
      line: `10db couldn't read whether "${getTask(ctx.tx, row.taskId).title}" meets its checks`,
      body: [
        REASON[outcome],
        'The Linear issue stays at review.',
        `10db tries again every hour at first, then less often, for 30 days from the landing. Next try: ${nextTryText(next)}.`,
      ].join('\n\n'),
    });
  });
}

/** A read was made: the run is settled (fix tasks, QA steps) and its issue's status is checked again. */
function afterRead(deps: RereadLoopDeps, id: WorkstreamId): void {
  deps.state.write((ctx) => {
    deleteAppSetting(ctx, rereadKey(id));
  });
  settleLandedRuns({ state: deps.state, log: deps.log }, [id]);
  const holder = linkHolderOf(deps.state.db, getWorkstreamRow(deps.state.db, id).taskId);
  if (holder === null) return;
  deps.state.write((ctx) => {
    queueIssueCheck(ctx, holder, `reread:${id}`);
  });
  deps.onQueued?.(holder);
}

/**
 * Reads again each recently landed run that has no usable acceptance read, one at a time. A run that can't be read
 * is tried less often (1 hour after the first miss, 6 after the second, then daily) and gets one notice that says
 * why and when it is tried next; a read deletes its back-off. A run is looked at only inside the sweep's window, so
 * the tries end 30 days after the landing. Never throws: a run it can't handle is logged and left for the next pass.
 */
export async function rereadLoopRuns(deps: RereadLoopDeps): Promise<RereadLoopResult> {
  let read = 0;
  let missed = 0;
  let waiting = 0;
  const stopping = () => deps.signal.aborted;
  for (const id of deps.ids) {
    // Most runs need no read and end without a real wait, so the loop gives the event loop its own turns.
    await new Promise((resolve) => setImmediate(resolve));
    if (stopping()) break;
    try {
      const kept = stateOf(deps.state.db, id);
      if (kept !== null && Date.parse(kept.nextAt) > deps.nowMs) {
        waiting += 1;
        continue;
      }
      const outcome = await deps.runner.rereadAcceptance(id, deps.signal);
      // A completed read has committed evidence to settle. Stopping an unfinished read is no miss.
      if (outcome !== 'read' && stopping()) break;
      if (outcome === 'read') {
        afterRead(deps, id);
        read += 1;
      } else if (outcome === 'not_needed') {
        if (kept !== null)
          deps.state.write((ctx) => {
            deleteAppSetting(ctx, rereadKey(id));
          });
      } else {
        recordMiss(deps, id, outcome);
        missed += 1;
      }
    } catch (error) {
      deps.log.warn({ err: error, workstreamId: id }, 'could not read a landed run again');
    }
  }
  return { read, missed, waiting };
}
