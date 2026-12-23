import {
  blockingFindings,
  reviewRounds,
  StepRole,
  Verdict,
  WorkstreamState,
  type ActivityRow,
  type BatchDto,
  type Notice,
} from '@10db/contracts';
import type { RunWithSteps } from '../../daemon/run-steps';
import { shippedAtLimitLine, taskHistory, taskNotices } from './task-state';

/** What kind of thing happened, which picks the mark a line wears. */
export const TaskEventKind = {
  Started: 'started',
  Built: 'built',
  Passed: 'passed',
  SentBack: 'sent_back',
  Warning: 'warning',
  Note: 'note',
} as const;
export type TaskEventKind = (typeof TaskEventKind)[keyof typeof TaskEventKind];

/** One line of a task's Activity: something that happened to it, once. */
export interface TaskEvent {
  readonly key: string;
  readonly kind: TaskEventKind;
  readonly line: string;
  /** The rest of what it says, behind the line; empty when the line says it all. */
  readonly body: string;
  /** When it happened; null for something that stands now and carries no time. */
  readonly at: string | null;
  /** How many times it happened, folded into this one line. */
  readonly count: number;
  /** The notice behind it, for one 10db decided and the builder may undo. */
  readonly row: ActivityRow | null;
}

const event = (
  key: string,
  kind: TaskEventKind,
  line: string,
  at: string | null,
  body = '',
): TaskEvent => ({ key, kind, line, body, at, count: 1, row: null });

const noticeKind = (tone: Notice['tone']): TaskEventKind =>
  tone === 'warning' ? TaskEventKind.Warning : TaskEventKind.Note;

const PASSED: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Plan accepted',
  [StepRole.PlanReview]: 'Plan approved',
  [StepRole.Implement]: 'Built',
  [StepRole.Review]: 'Review passed',
  [StepRole.Qa]: 'Testing passed',
};

const FOUND: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Plan',
  [StepRole.PlanReview]: 'Plan review',
  [StepRole.Implement]: 'Build',
  [StepRole.Review]: 'Review',
  [StepRole.Qa]: 'Testing',
};

/** A run is made when it is put in line, and may wait there before its first step. */
function startedWords(run: RunWithSteps): string {
  if (run.pulledAt !== null) return 'Started by Auto-start';
  const waiting =
    run.state === WorkstreamState.Queued && run.steps.every((step) => step.startedAt === null);
  return waiting ? 'Put in line' : 'Started';
}

/** The run's own milestones: its start, each build it reported and each verdict. */
function runEvents(run: RunWithSteps): TaskEvent[] {
  const built = run.steps
    .filter((step) => step.role === StepRole.Implement)
    .flatMap((step) => [...(step.earlierReports ?? []), ...(step.report ? [step.report] : [])])
    .map((report) => event(`built:${report.at}`, TaskEventKind.Built, 'Built', report.at));
  const reviewed = reviewRounds(run.steps).map((round) => {
    const { at, verdict } = round.result;
    const key = `review:${String(round.stepIndex)}:${at}`;
    if (verdict !== Verdict.Reject) return event(key, TaskEventKind.Passed, PASSED[round.role], at);
    const found = blockingFindings(round.result);
    const problems =
      found.length === 0
        ? 'sent it back'
        : `found ${String(found.length)} ${found.length === 1 ? 'problem' : 'problems'}`;
    return event(
      key,
      TaskEventKind.SentBack,
      `${FOUND[round.role]} ${problems}`,
      at,
      found.map((finding) => finding.text).join('\n\n'),
    );
  });
  return [
    event(`started:${run.id}`, TaskEventKind.Started, startedWords(run), run.createdAt),
    ...built,
    ...reviewed,
  ];
}

/**
 * Everything that happened to a task, newest first, with what stands now above it: its run's milestones, and the
 * notices its run, its batch and the daemon posted. The same notice from two places, or posted again, is one
 * line.
 */
export function taskTimeline(
  run: RunWithSteps | undefined,
  batch: BatchDto | undefined,
  posted: readonly ActivityRow[],
): readonly TaskEvent[] {
  const found: TaskEvent[] = [];
  const said = new Map<string, number>();
  const add = (next: TaskEvent): void => {
    const same = `${next.line}\n${next.body}`;
    const at = said.get(same);
    const first = at === undefined ? undefined : found[at];
    if (at === undefined || first === undefined || next.kind === TaskEventKind.Built) {
      said.set(same, found.length);
      found.push(next);
      return;
    }
    found[at] = {
      ...first,
      // Something that stands now and was posted too takes the time it was posted at.
      at: first.at ?? next.at,
      row: first.row ?? next.row,
      count: first.at === null ? next.count : first.count + next.count,
    };
  };
  for (const notice of [...taskNotices(run, batch), ...taskHistory(run, batch)])
    add(event(`standing:${notice.key}`, noticeKind(notice.tone), notice.line, null, notice.body));
  const atLimit = shippedAtLimitLine(run);
  if (atLimit !== null)
    add(event('at-limit', TaskEventKind.Warning, 'Shipped with open findings', null, atLimit));
  for (const row of posted)
    add({
      key: `posted:${String(row.seq)}`,
      kind: noticeKind(row.tone),
      line: row.line,
      body: row.body,
      at: row.at,
      count: row.count,
      row: row.decision === undefined ? null : row,
    });
  if (run !== undefined) for (const milestone of runEvents(run)) add(milestone);
  // What stands now has no time and leads; the sort is stable, so ties keep the order they were found in.
  return found.sort((a, b) =>
    a.at === null || b.at === null
      ? Number(a.at !== null) - Number(b.at !== null)
      : b.at.localeCompare(a.at),
  );
}
