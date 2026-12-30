import { z } from 'zod';
import { AccountId, InboxItemId, ProjectId, TaskId } from './ids';
import { Rigor } from './rigor';
import { StepRole } from './states';

/**
 * `GET /night-report`: a window of the builder's choosing. A date (`2026-11-28`) is local midnight; a full timestamp
 * is taken as it is. Neither given, the window is the last night: 19:00 to 08:00 local, or, asked before 08:00, 19:00
 * to now; only `until`, the day before it. The Markdown file is written only when `save` is `true`.
 */
export const NightReportQuery = z.object({
  since: z.string().min(1).optional(),
  until: z.string().min(1).optional(),
  save: z.enum(['true']).optional(),
});
export type NightReportQuery = z.infer<typeof NightReportQuery>;

/** A median and a 90th percentile, in hours; null when nothing landed. */
const Spread = z.object({ median: z.number().nullable(), p90: z.number().nullable() });

/** One project's runs created in the window, grouped by the provider their sessions ran on. */
export const NightReportRunGroup = z.object({
  /** `claude`, `codex`, `claude+codex`, or `none` for runs that never started a session. */
  provider: z.string(),
  runs: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  cancelledByBuilder: z.number().int().nonnegative(),
  sessionsPerRun: z.number(),
  handoffsPerRun: z.number(),
  checksPerRun: z.number(),
  checkMinutesPerRun: z.number(),
  checkFailurePercent: z.number(),
  leadHoursMedian: z.number().nullable(),
  leadHoursMeanDone: z.number().nullable(),
});
export type NightReportRunGroup = z.infer<typeof NightReportRunGroup>;

/** What one root outcome (the builder- or goal-authored task) cost, with its loop-filed follow-ups folded in. */
export const NightReportRoot = z.object({
  taskId: TaskId,
  title: z.string(),
  /**
   * `verified`: a landing whose own check was green. `unverified`: it landed but that check was not green.
   * `target_not_met` and `target_unread`: it landed green, but a target 10db times at landing was not met, or
   * has no reading.
   */
  landing: z.enum(['verified', 'target_unread', 'target_not_met', 'unverified', 'none']),
  landedAt: z.string().nullable(),
  /** Hours from the first run queued to the first verified landing. */
  leadHours: z.number().nullable(),
  runs: z.number().int().nonnegative(),
  followUpRuns: z.number().int().nonnegative(),
  sessions: z.number().int().nonnegative(),
  handoffs: z.number().int().nonnegative(),
  checkMinutes: z.number(),
  /** Claude plan share the plan meter apportioned to these runs' sessions, in percent of the plan's limit. */
  planSharePercent: z.number(),
  codexTokens: z.number().int().nonnegative(),
});
export type NightReportRoot = z.infer<typeof NightReportRoot>;

const Count = z.object({ name: z.string(), count: z.number().int().nonnegative() });

export const NightReportLanes = z.object({
  laneCap: z.number().int(),
  averageActiveLanes: z.number(),
  /** Minutes with queued work and a free lane when every queued run was waiting on something else. */
  blockedMinutes: z.number().int().nonnegative(),
  /** Minutes with a free lane and queued work that looked startable: idle minutes with a free lane and eligible work. */
  idleLaneMinutesWithEligibleWork: z.number().int().nonnegative(),
  minutesAtProjectCap: z.number().int().nonnegative(),
  minutesMachineLanesFull: z.number().int().nonnegative(),
  minutesNoQueuedWork: z.number().int().nonnegative(),
  /** Queued run-minutes while a lane was free, by what each run waited on. */
  waitMinutesByKind: z.array(Count),
  /** How long the oldest queued run that nothing blocked had waited when the window ended; null when none. */
  oldestReadyMinutes: z.number().nullable(),
});
export type NightReportLanes = z.infer<typeof NightReportLanes>;

export const NightReportProject = z.object({
  projectId: ProjectId,
  name: z.string(),
  delivery: z.string(),
  groups: z.array(NightReportRunGroup),
  /** Root outcomes with a verified landing in the window. */
  verifiedLandings: z.number().int().nonnegative(),
  /** Root outcomes that landed in the window without a green check on the landed change. */
  unverifiedLandings: z.number().int().nonnegative(),
  /** Root outcomes that landed green but did not meet a target 10db timed at landing. */
  targetNotMetLandings: z.number().int().nonnegative().default(0),
  /** Root outcomes that landed green with a target 10db timed at landing still unread. */
  targetUnreadLandings: z.number().int().nonnegative().default(0),
  /** Hours from first queued to landed over the verified landings. */
  lead: Spread,
  /** Runs the loop filed (follow-ups, CI fixes, flaky-test fixes) that were counted as cost. */
  loopFiledRuns: z.number().int().nonnegative(),
  /** Loop-filed runs whose root could not be found; their cost is not credited to any outcome. */
  loopFiledRunsWithoutRoot: z.number().int().nonnegative(),
  roots: z.array(NightReportRoot),
  handoffCauses: z.array(Count),
  /** Inbox cards the builder had to decide, opened in the window, by kind. */
  asksByKind: z.array(Count),
  /** Inbox cards opened in the window that asked nothing (statuses and rule-decided cards), by kind. */
  otherCardsByKind: z.array(Count),
  /** Runs that reached Done after their review rounds ran out with a rejection. */
  falseSuccesses: z.number().int().nonnegative(),
  /** Runs that ended Failed or Cancelled in the window, by the reason recorded. */
  stopped: z.array(Count),
  checkFailures: z.object({
    total: z.number().int().nonnegative(),
    /** Passed on a rerun with no new commit between. */
    flaky: z.number().int().nonnegative(),
    /** The rest: the run's own change, or the base, which is not recorded yet. */
    ownOrBase: z.number().int().nonnegative(),
  }),
  /** Hours runs spent HELD, by the reason the hold recorded. */
  heldHours: z.array(z.object({ name: z.string(), hours: z.number() })),
  lanes: NightReportLanes,
});
export type NightReportProject = z.infer<typeof NightReportProject>;

/** A card the report names: the project it is in, its title and the card itself. */
export const NightReportCardLine = z.object({
  project: z.string(),
  title: z.string(),
  inboxItemId: InboxItemId.optional(),
});
export type NightReportCardLine = z.infer<typeof NightReportCardLine>;

/** What a lane assumed when it asked, and how it stands. */
export const NightReportAssumption = z.object({
  project: z.string(),
  /** The task whose lane assumed it; the report links to it. */
  taskId: TaskId.optional(),
  question: z.string(),
  /** The option the lane went ahead on; null when it assumed none. */
  assumed: z.string().nullable(),
  outcome: z.string(),
  /** What was answered and what the lane did, as the report prints it. */
  fact: z.string(),
});
export type NightReportAssumption = z.infer<typeof NightReportAssumption>;

/**
 * What one account paid for in the window. A plan account shows the share of its plan's limit; a keyed or
 * Bedrock account has no plan limit, so it shows tokens and dollars; a Codex plan shows Codex tokens.
 */
export const NightReportAccountUse = z.object({
  accountId: AccountId,
  label: z.string(),
  kind: z.string(),
  sessions: z.number().int().nonnegative(),
  /** Percent of the plan's limit the sessions took; null where the account has no Claude plan meter. */
  planSharePercent: z.number().nullable(),
  tokens: z.number().int().nonnegative(),
  costUsd: z.number().nullable(),
  /** The account bills by use and has no plan limit to run out. */
  noPlanLimit: z.boolean(),
});
export type NightReportAccountUse = z.infer<typeof NightReportAccountUse>;

const Tally = z.number().int().nonnegative();

/** One round of one reviewing role at one rigor. Rounds from the fourth share a row. */
export const NightReportReviewRound = z.object({
  role: z.enum(StepRole),
  rigor: z.enum(Rigor),
  round: z.number().int().positive(),
  verdicts: Tally,
  rejections: Tally,
  blocking: Tally,
  nonBlocking: Tally,
  /** Tasks whose last verdict was in this round, and of those the ones it left rejected. */
  stopped: Tally,
  endedRejected: Tally,
  /**
   * From round 2, the blockers by what the reviewer said of each: an earlier finding again, breakage from the
   * fix, a new security or data-loss problem, or a missed instance of a class already being fixed. A free-text
   * rejection says nothing, so it is unclassified.
   */
  repeat: Tally,
  fromFix: Tally,
  newRisk: Tally,
  missed: Tally,
  unclassified: Tally,
});
export type NightReportReviewRound = z.infer<typeof NightReportReviewRound>;

/** The review rounds of the tasks reviewed last, whatever the report's window. */
export const NightReportReviewRounds = z.object({
  tasks: Tally,
  rows: z.array(NightReportReviewRound),
  /** The rigors whose default review rounds these counts raise, and to what. */
  raised: z.array(z.object({ rigor: z.enum(Rigor), reviewRounds: Tally })),
});
export type NightReportReviewRounds = z.infer<typeof NightReportReviewRounds>;

/** How 10db did at finishing the runs their reviews stopped since `since`, whatever the report's window. */
export const NightReportStoppedRuns = z.object({
  since: z.iso.datetime(),
  stopped: Tally,
  /** Finished by 10db's own tries alone. */
  finishedFirstTry: Tally,
  finishedLater: Tally,
  couldNotFinish: Tally,
  /** When 10db gave up on the oldest of those; null with none. */
  oldestUnfinishedAt: z.iso.datetime().nullable(),
  /** Retried, closed or cancelled by someone else at any point. */
  takenOver: Tally,
  going: Tally,
  /** What 10db's own tries used, except on the runs taken over since. */
  sessions: Tally,
  minutes: Tally,
  /** Tasks finished in the same two weeks, however they got there. */
  tasksFinished: Tally,
  /** Cards raised in them that only the builder could decide, answered since or not. */
  decisions: Tally,
});
export type NightReportStoppedRuns = z.infer<typeof NightReportStoppedRuns>;

export const NightReportDto = z.object({
  since: z.iso.datetime(),
  until: z.iso.datetime(),
  generatedAt: z.iso.datetime(),
  projects: z.array(NightReportProject),
  /** What the lanes assumed in the window instead of waiting for an answer. */
  assumptions: z.array(NightReportAssumption),
  /** Asks open now that only the builder can decide. */
  decisionsNeeded: z.array(NightReportCardLine),
  /** Asks open now that only the builder's hands can fix: sign-ins, disk, backups, the judge. */
  setupHealth: z.array(NightReportCardLine),
  /** Statuses that listed what a run skipped while the builder was away, raised in the window. */
  skipped: z.array(NightReportCardLine),
  /** Cards raised in the window that list changed settings files and no skipped call; never also in `skipped`. */
  settingsChanged: z.array(NightReportCardLine),
  accounts: z.array(NightReportAccountUse),
  reviewRounds: NightReportReviewRounds,
  stoppedRuns: NightReportStoppedRuns,
  /** The night's binding constraint, in plain words. */
  constraint: z.string(),
  /** What the report cannot say yet. */
  notes: z.array(z.string()),
  markdown: z.string(),
  /** Where the Markdown file was saved; null when it was not asked for or could not be written. */
  path: z.string().nullable(),
});
export type NightReportDto = z.infer<typeof NightReportDto>;
