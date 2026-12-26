import {
  WorkstreamState,
  type NightReportDto,
  type NightReportProject,
  type NightReportRoot,
  type NightReportRunGroup,
  type TaskId,
} from '@10db/contracts';
import type { NightReportInputs, NightReportRunRows } from '@10db/db';
import { createRootResolver, judgeRunLanding, Landing, type RunStanding } from './attribution';
import { bindingConstraint } from './constraint';
import { replayLanes, type LaneFigures } from './lanes';
import { morningSections, type MorningSections } from './morning-sections';
import { mean, median, quantile } from './quantiles';
import { figuresOf, heldHours, type RunFigures } from './run-figures';
import type { ReportWindow } from './window';

const HOUR_MS = 3_600_000;
const STOPPED_REASON_LENGTH = 90;
const NOT_RECORDED = 'not recorded';

export interface ComputedReport extends MorningSections {
  readonly projects: NightReportDto['projects'];
  readonly constraint: string;
  readonly notes: string[];
}

const NOTES: string[] = [
  "A pull request lands when it merges, and is verified when it auto-merged or its required checks passed and every target 10db times at landing was read and met; main's own CI after the merge is not read yet. A merge with no recorded merge time is counted in no night.",
  'Check failures caused by the base branch are not recorded yet, so they sit in "own or base".',
  "Plan share is the plan meter's share for lane sessions; the rest of a plan's use (the builder's own sessions) is unallocated and not shown. Codex records thread tokens only.",
  'A run records one wait at a time, so blocked time names the last wait the scheduler gave, not every blocker.',
];

/** Which of a root's landings stands for it: the best first. */
const LANDING_ORDER: Readonly<Record<Landing, number>> = {
  [Landing.Verified]: 0,
  [Landing.TargetUnread]: 1,
  [Landing.TargetNotMet]: 2,
  [Landing.Unverified]: 3,
  [Landing.None]: 4,
};

const count = (map: ReadonlyMap<string, number>): { name: string; count: number }[] =>
  [...map]
    .map(([name, n]) => ({ name, count: n }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

const bump = (map: Map<string, number>, key: string, by = 1): void => {
  map.set(key, (map.get(key) ?? 0) + by);
};

/** A card's kind for the report: a flag card's fold key head (`pr-checks`), else its row kind. */
function cardKindOf(card: NightReportInputs['cards'][number]): string {
  if (card.kind !== 'flag' || card.foldKey === null) return card.kind;
  return card.foldKey.split(':')[0] ?? card.kind;
}

/** One project's cards of the window, asks or the rest, counted by kind. */
function cardCounts(
  cards: NightReportInputs['cards'],
  projectId: string,
  ask: boolean,
): { name: string; count: number }[] {
  const kinds = new Map<string, number>();
  for (const card of cards)
    if (card.projectId === projectId && card.ask === ask) bump(kinds, cardKindOf(card));
  return count(kinds);
}

const round = (n: number, places = 1): number => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

function groupOf(
  runs: readonly { run: NightReportRunRows; fig: RunFigures }[],
): NightReportRunGroup[] {
  const byProvider = new Map<string, typeof runs>();
  for (const r of runs) {
    const key = r.fig.providers.length === 0 ? 'none' : r.fig.providers.join('+');
    byProvider.set(key, [...(byProvider.get(key) ?? []), r]);
  }
  return [...byProvider]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([provider, rs]) => {
      const n = rs.length;
      const done = rs.filter((r) => r.run.state === WorkstreamState.Done);
      const checks = rs.reduce((s, r) => s + r.fig.checks, 0);
      const failed = rs.reduce((s, r) => s + r.fig.checkFailures, 0);
      const leads = done.flatMap((r) => (r.fig.leadHours === null ? [] : [r.fig.leadHours]));
      const med = median(leads);
      const avg = mean(leads);
      return {
        provider,
        runs: n,
        done: done.length,
        failed: rs.filter((r) => r.run.state === WorkstreamState.Failed).length,
        cancelled: rs.filter((r) => r.run.state === WorkstreamState.Cancelled).length,
        cancelledByBuilder: rs.filter(
          (r) => r.run.state === WorkstreamState.Cancelled && r.fig.cancelledByBuilder,
        ).length,
        sessionsPerRun: round(rs.reduce((s, r) => s + r.fig.sessions, 0) / n),
        handoffsPerRun: round(rs.reduce((s, r) => s + r.fig.handoffs, 0) / n),
        checksPerRun: round(checks / n),
        checkMinutesPerRun: round(rs.reduce((s, r) => s + r.fig.checkMinutes, 0) / n),
        checkFailurePercent: checks === 0 ? 0 : Math.round((100 * failed) / checks),
        leadHoursMedian: med === null ? null : round(med),
        leadHoursMeanDone: avg === null ? null : round(avg),
      };
    });
}

function stoppedReason(reason: string | null): string {
  const text = (reason ?? 'no reason recorded').replace(/\s+/g, ' ').trim();
  return text.length > STOPPED_REASON_LENGTH
    ? `${text.slice(0, STOPPED_REASON_LENGTH - 1)}…`
    : text;
}

/**
 * Computes the report for a window from the store's rows: per project, the runs created in it, the root outcomes that
 * landed in it with their whole cost, and how lanes were used. Pure; `machineLaneCap` is the Mac's lane limit and
 * `standingOf` reads what a run's task asks for and what was accepted of it.
 */
export function computeNightReport(
  inputs: NightReportInputs,
  window: ReportWindow,
  machineLaneCap: number,
  standingOf: (run: NightReportRunRows) => RunStanding,
): ComputedReport {
  const sinceMs = window.since.getTime();
  const untilMs = window.until.getTime();
  const inWindow = (at: string): boolean => Date.parse(at) >= sinceMs && Date.parse(at) < untilMs;
  const rootOf = createRootResolver(inputs);
  const tasks = new Map(inputs.tasks.map((t) => [t.id, t]));
  const figures = new Map(inputs.runs.map((r) => [r.id, figuresOf(r)]));
  const batches = new Map<string, (typeof inputs.batches)[number]>(
    inputs.batches.map((b) => [b.id, b]),
  );

  // Landings in the window, by the root they are credited to. Only the root's own runs earn a landing: a follow-up
  // that lands is cost, so a root is not credited a second time, days later.
  const landings = new Map<TaskId, { landing: Landing; at: string }>();
  for (const run of inputs.runs) {
    if (run.state !== WorkstreamState.Done || run.batchId === null) continue;
    const batch = batches.get(run.batchId);
    if (batch === undefined) continue;
    const { landing, at } = judgeRunLanding(batch, run, () => standingOf(run));
    if (landing === Landing.None || at === null || !inWindow(at)) continue;
    const root = rootOf(run.taskId).root;
    if (root === null || root !== run.taskId) continue;
    const held = landings.get(root);
    const better =
      held === undefined ||
      LANDING_ORDER[landing] < LANDING_ORDER[held.landing] ||
      (held.landing === landing && at < held.at);
    if (better) landings.set(root, { landing, at });
  }

  const runsByRoot = new Map<TaskId, NightReportRunRows[]>();
  for (const run of inputs.runs) {
    const root = rootOf(run.taskId).root;
    if (root !== null) runsByRoot.set(root, [...(runsByRoot.get(root) ?? []), run]);
  }

  const lanes = replayLanes(
    inputs.runs,
    inputs.projects.map((p) => ({ id: p.id, maxLanes: p.maxLanes })),
    machineLaneCap,
    window,
  );

  const projects: NightReportProject[] = [];
  const laneByName = new Map<string, LaneFigures>();
  for (const project of inputs.projects) {
    const cohort = inputs.runs
      .filter((r) => r.projectId === project.id && inWindow(r.createdAt))
      .map((run) => ({ run, fig: figures.get(run.id) ?? figuresOf(run) }));
    const projectRuns = inputs.runs.filter((r) => r.projectId === project.id);
    const lane = lanes.get(project.id);

    const roots: NightReportRoot[] = [];
    for (const [rootId, runs] of runsByRoot) {
      const task = tasks.get(rootId);
      if (task?.projectId !== project.id) continue;
      const landed = landings.get(rootId);
      if (landed === undefined && !runs.some((r) => inWindow(r.createdAt))) continue;
      const own = runs.filter((r) => r.taskId === rootId);
      const figs = runs.map((r) => figures.get(r.id) ?? figuresOf(r));
      const firstQueued = Math.min(
        ...(own.length > 0 ? own : runs).map((r) => Date.parse(r.createdAt)),
      );
      roots.push({
        taskId: rootId,
        title: task.title,
        landing: landed?.landing ?? Landing.None,
        landedAt: landed?.at ?? null,
        leadHours:
          landed?.landing === Landing.Verified
            ? round((Date.parse(landed.at) - firstQueued) / HOUR_MS)
            : null,
        runs: own.length,
        followUpRuns: runs.length - own.length,
        sessions: figs.reduce((s, f) => s + f.sessions, 0),
        handoffs: figs.reduce((s, f) => s + f.handoffs, 0),
        checkMinutes: round(figs.reduce((s, f) => s + f.checkMinutes, 0)),
        planSharePercent: round(
          figs.reduce((s, f) => s + f.claudeSharePercent, 0),
          2,
        ),
        codexTokens: figs.reduce((s, f) => s + f.codexTokens, 0),
      });
    }
    roots.sort(
      (a, b) =>
        LANDING_ORDER[a.landing] - LANDING_ORDER[b.landing] ||
        (a.landedAt ?? '').localeCompare(b.landedAt ?? '') ||
        b.sessions - a.sessions,
    );
    const verified = roots.filter((r) => r.landing === Landing.Verified);
    if (cohort.length === 0 && roots.length === 0 && (lane?.averageActiveLanes ?? 0) === 0)
      continue;

    const causes = new Map<string, number>();
    const stopped = new Map<string, number>();
    let falseSuccesses = 0;
    let loopFiledRuns = 0;
    let loopFiledRunsWithoutRoot = 0;
    let checkTotal = 0;
    let flaky = 0;
    for (const { run, fig } of cohort) {
      for (const cause of run.handoffCauses) bump(causes, cause ?? NOT_RECORDED);
      if (run.state === WorkstreamState.Done && run.shippedAtLimit) falseSuccesses += 1;
      const origin = rootOf(run.taskId);
      if (origin.loopFiled) loopFiledRuns += 1;
      if (origin.root === null) loopFiledRunsWithoutRoot += 1;
      checkTotal += fig.checkFailures;
      flaky += fig.flakyFailures;
    }
    for (const run of projectRuns) {
      const fig = figures.get(run.id);
      if (fig?.endedAt == null || !inWindow(fig.endedAt)) continue;
      if (run.state === WorkstreamState.Failed || run.state === WorkstreamState.Cancelled)
        bump(
          stopped,
          `${run.state === WorkstreamState.Failed ? 'failed' : 'cancelled'}: ${stoppedReason(fig.endReason)}`,
        );
    }
    const held = heldHours(projectRuns, sinceMs, untilMs);
    const idle = lane === undefined ? 0 : sum(lane.eligibleByKind);
    if (lane !== undefined) laneByName.set(project.name, lane);
    const leads = verified.flatMap((r) => (r.leadHours === null ? [] : [r.leadHours]));

    projects.push({
      projectId: project.id,
      name: project.name,
      delivery: project.delivery,
      groups: groupOf(cohort),
      verifiedLandings: verified.length,
      unverifiedLandings: roots.filter((r) => r.landing === Landing.Unverified).length,
      targetNotMetLandings: roots.filter((r) => r.landing === Landing.TargetNotMet).length,
      targetUnreadLandings: roots.filter((r) => r.landing === Landing.TargetUnread).length,
      lead: { median: orNull(median(leads), round), p90: orNull(quantile(leads, 0.9), round) },
      loopFiledRuns,
      loopFiledRunsWithoutRoot,
      roots,
      handoffCauses: count(causes),
      asksByKind: cardCounts(inputs.cards, project.id, true),
      otherCardsByKind: cardCounts(inputs.cards, project.id, false),
      falseSuccesses,
      stopped: count(stopped),
      checkFailures: { total: checkTotal, flaky, ownOrBase: checkTotal - flaky },
      heldHours: [...held]
        .map(([name, hours]) => ({ name, hours: round(hours) }))
        .sort((a, b) => b.hours - a.hours),
      lanes: {
        laneCap: project.maxLanes,
        averageActiveLanes: round(lane?.averageActiveLanes ?? 0, 2),
        blockedMinutes: lane === undefined ? 0 : sum(lane.blockedByKind),
        idleLaneMinutesWithEligibleWork: idle,
        minutesAtProjectCap: lane?.atProjectCap ?? 0,
        minutesMachineLanesFull: lane?.machineLanesFull ?? 0,
        minutesNoQueuedWork: lane?.noQueuedWork ?? 0,
        waitMinutesByKind: lane === undefined ? [] : count(lane.waitMinutes),
        oldestReadyMinutes: lane?.oldestReadyMinutes ?? null,
      },
    });
  }
  return {
    projects,
    ...morningSections(inputs),
    constraint: bindingConstraint(laneByName, machineLaneCap),
    notes: [...NOTES],
  };
}

function sum(map: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const n of map.values()) total += n;
  return total;
}

function orNull(value: number | null, f: (n: number) => number): number | null {
  return value === null ? null : f(value);
}
