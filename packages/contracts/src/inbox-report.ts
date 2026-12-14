import { z } from 'zod';
import { NightReportAccountUse, NightReportAssumption, NightReportCardLine } from './night-report';
import { ProjectId, TaskId, WorkstreamId } from './ids';
import { WatchpointChange, WatchpointLoudness } from './watchpoint-hit';

/**
 * How far back the Report reaches: since the builder last marked it read, or the last 24 hours or 7 days.
 * The Report is rolling; it has no fixed morning.
 */
export const ReportWindowKind = { SinceRead: 'since_read', Day: 'day', Week: 'week' } as const;
export type ReportWindowKind = (typeof ReportWindowKind)[keyof typeof ReportWindowKind];

/** `GET /report`; the window is since the last read by default. */
export const ReportQuery = z.object({
  window: z.enum(ReportWindowKind).default(ReportWindowKind.SinceRead),
});
export type ReportQuery = z.infer<typeof ReportQuery>;

/** What the Report says of a watchpoint's reading: `unknown` is a change no rule table recognised. */
export const ReportReadingChange = z.enum(WatchpointChange);

/** One finished task's reading of one watchpoint: where it was, and the files that matched. */
export const ReportReading = z.object({
  taskId: TaskId,
  workstreamId: WorkstreamId,
  taskTitle: z.string(),
  projectId: ProjectId,
  project: z.string(),
  at: z.iso.datetime(),
  change: ReportReadingChange,
  /** The first matched paths; `fileCount` is how many matched in all. */
  files: z.array(z.string()),
  fileCount: z.number().int().nonnegative(),
  /** Set when a fresh reviewer cleared the hit (a watchpoint set to Review): its reason. Such a line is worth knowing. */
  reviewerCleared: z.string().optional(),
});
export type ReportReading = z.infer<typeof ReportReading>;

/**
 * One watchpoint's readings in the window. Risky and unknown readings are listed; additive ones are folded to
 * a count with one line each (`additive`).
 */
export const ReportWatchpointGroup = z.object({
  key: z.string(),
  label: z.string(),
  loudness: z.enum(WatchpointLoudness),
  listed: z.array(ReportReading),
  additive: z.array(ReportReading),
});
export type ReportWatchpointGroup = z.infer<typeof ReportWatchpointGroup>;

/**
 * `GET /report`: what changed since the window began. Decisions and setup health are the asks open now; the
 * other sections are the window's own. `counts` are what the Inbox's pinned row says.
 */
export const ReportDto = z.object({
  window: z.enum(ReportWindowKind),
  since: z.iso.datetime(),
  until: z.iso.datetime(),
  /** When the builder last marked the Report read; null before the first time. */
  lastReadAt: z.iso.datetime().nullable(),
  counts: z.object({
    decisions: z.number().int().nonnegative(),
    worthKnowing: z.number().int().nonnegative(),
    routine: z.number().int().nonnegative(),
  }),
  decisions: z.array(NightReportCardLine),
  setupHealth: z.array(NightReportCardLine),
  watchpoints: z.array(ReportWatchpointGroup),
  assumptions: z.array(NightReportAssumption),
  skipped: z.array(NightReportCardLine),
  settingsChanged: z.array(NightReportCardLine),
  accounts: z.array(NightReportAccountUse),
});
export type ReportDto = z.infer<typeof ReportDto>;

/**
 * `POST /report/read`: the Report is read up to `until`, the end of the window the builder was shown, so what landed
 * while it was open stays unread. A later time than now is taken as now.
 */
export const ReportReadInput = z.object({ until: z.iso.datetime() });
export type ReportReadInput = z.infer<typeof ReportReadInput>;

/** What `POST /report/read` answers: where the next since-read window starts. */
export const ReportReadDto = z.object({ lastReadAt: z.iso.datetime() });
export type ReportReadDto = z.infer<typeof ReportReadDto>;
