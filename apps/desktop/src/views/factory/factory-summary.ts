import { WorkstreamState, type WorkstreamSummaryDto } from '@10db/contracts';
import { withSteps, type RunSteps, type RunWithSteps } from '../../daemon/run-steps';
import { LiveGroup } from './live-groups';

/** The parts of a stacked bar, in the order they are drawn: merged work on the left, waiting work on the right. */
export const BarPart = {
  Merged: 'merged',
  Running: 'running',
  InReview: 'in_review',
  NeedsYou: 'needs_you',
  Waiting: 'waiting',
  Stopped: 'stopped',
} as const;
export type BarPart = (typeof BarPart)[keyof typeof BarPart];

export const BAR_ORDER: readonly BarPart[] = [
  BarPart.Merged,
  BarPart.Running,
  BarPart.InReview,
  BarPart.NeedsYou,
  BarPart.Waiting,
  BarPart.Stopped,
];

export type BarCounts = Readonly<Record<BarPart, number>>;

const PART_OF: Readonly<Record<LiveGroup, BarPart>> = {
  [LiveGroup.NeedsYou]: BarPart.NeedsYou,
  [LiveGroup.Running]: BarPart.Running,
  [LiveGroup.InReview]: BarPart.InReview,
  [LiveGroup.Waiting]: BarPart.Waiting,
  [LiveGroup.Stopped]: BarPart.Stopped,
  [LiveGroup.Done]: BarPart.Merged,
};

/** One run in the section `liveGroups` put it in. */
export interface LiveRow {
  readonly group: LiveGroup;
  readonly run: RunWithSteps;
}

/** The sections' runs in one list, each with the steps read for it (a run not read yet has none). */
export function flatRows(
  groups: readonly { readonly group: LiveGroup; readonly rows: readonly WorkstreamSummaryDto[] }[],
  steps: RunSteps,
): LiveRow[] {
  return groups.flatMap(({ group, rows }) =>
    rows.map((run) => ({ group, run: withSteps(run, steps) })),
  );
}

export function barCounts(rows: readonly LiveRow[]): BarCounts {
  const counts: Record<BarPart, number> = {
    merged: 0,
    running: 0,
    in_review: 0,
    needs_you: 0,
    waiting: 0,
    stopped: 0,
  };
  for (const row of rows) counts[PART_OF[row.group]] += 1;
  return counts;
}

/** A goal's bar from its progress: merged, in review, and the rest still to land. */
export function goalBar(progress: {
  readonly merged: number;
  readonly inReview: number;
  readonly total: number;
}): BarCounts {
  return {
    merged: progress.merged,
    running: 0,
    in_review: progress.inReview,
    needs_you: 0,
    waiting: Math.max(0, progress.total - progress.merged - progress.inReview),
    stopped: 0,
  };
}

/** A project's verdict, what needs the builder first: "2 need you · 2 running · 1 couldn't finish · 6 merged today". */
export function projectLine(counts: BarCounts): string {
  const parts = [
    counts.needs_you > 0 ? `${String(counts.needs_you)} need you` : null,
    counts.running > 0 ? `${String(counts.running)} running` : null,
    counts.in_review > 0 ? `${String(counts.in_review)} in review` : null,
    counts.waiting > 0 ? `${String(counts.waiting)} waiting` : null,
    counts.stopped > 0 ? `${String(counts.stopped)} couldn't finish` : null,
    counts.merged > 0 ? `${String(counts.merged)} merged today` : null,
  ].filter((part) => part !== null);
  if (parts.length === 0) return 'Idle · nothing open';
  return projectRank(counts) === 2 ? `Idle · ${parts.join(' · ')}` : parts.join(' · ');
}

/** Where a project sorts: what needs the builder first, then what moves, then what is idle. */
export function projectRank(counts: BarCounts): number {
  if (counts.needs_you > 0) return 0;
  if (counts.running + counts.in_review + counts.waiting > 0) return 1;
  return 2;
}

/** A project starts open when something in it needs the builder or runs now. */
export function startsOpen(counts: BarCounts): boolean {
  return counts.needs_you + counts.running > 0;
}

/** A run waiting on a question someone other than the builder holds. */
export function waitsOnSomeoneElse(run: WorkstreamSummaryDto): boolean {
  return run.state === WorkstreamState.WaitingHuman && run.waitingOn !== null;
}
