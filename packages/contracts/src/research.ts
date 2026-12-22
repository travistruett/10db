import { z } from 'zod';
import {
  AccountId,
  ChatId,
  ConversationId,
  DecisionId,
  PrincipleId,
  ProjectId,
  ResearchFindingId,
  ResearchRunId,
  ResearchTopicId,
  TaskId,
} from './ids';
import { KnowledgeTarget } from './knowledge';
import { Effort } from './states';

// Radar (~/Agents/notes/10db/specs/2026-11-30-10db-radar-design.md): a run of 10db's own research session,
// the report it files through `file_report`, and the findings the builder turns into work.

/** What started a run. */
export const ResearchTrigger = {
  ResearchIt: 'research_it',
  /** A topic's rhythm came due, or it was due while the daemon was down. */
  Scheduled: 'scheduled',
  /** The builder pressed Run Now on a topic. */
  RunNow: 'run_now',
} as const;
export type ResearchTrigger = (typeof ResearchTrigger)[keyof typeof ResearchTrigger];

/** A run's state. `cut_short` is a run that hit its limit after filing a partial report. */
export const ResearchRunState = {
  Queued: 'queued',
  Running: 'running',
  Filed: 'filed',
  Failed: 'failed',
  CutShort: 'cut_short',
} as const;
export type ResearchRunState = (typeof ResearchRunState)[keyof typeof ResearchRunState];

/** What web reach the run had. */
export const ResearchSearchMode = {
  /** WebSearch and WebFetch, judged. */
  Web: 'web',
  /** Codex's live search: its web tool is shape-checked and judged by 10db's judge; a search Codex runs itself is not. */
  CodexLive: 'codex_live',
  /** WebFetch only: Claude on Bedrock, or a judge that is not Native. */
  FetchOnly: 'fetch_only',
  /** No web tools at all. */
  None: 'none',
} as const;
export type ResearchSearchMode = (typeof ResearchSearchMode)[keyof typeof ResearchSearchMode];

export const FindingVerdict = { Act: 'act', Try: 'try', Watch: 'watch' } as const;
export type FindingVerdict = (typeof FindingVerdict)[keyof typeof FindingVerdict];

export const FindingLens = {
  Ux: 'ux',
  Security: 'security',
  Cost: 'cost',
  Speed: 'speed',
  Reliability: 'reliability',
  Flow: 'flow',
} as const;
export type FindingLens = (typeof FindingLens)[keyof typeof FindingLens];

export const FindingSize = { Small: 'small', Feature: 'feature', Core: 'core' } as const;
export type FindingSize = (typeof FindingSize)[keyof typeof FindingSize];

export const FindingConfidence = { High: 'high', Medium: 'medium', Low: 'low' } as const;
export type FindingConfidence = (typeof FindingConfidence)[keyof typeof FindingConfidence];

/** A finding's triage state. `watching` is reserved for a later milestone. */
export const FindingState = {
  Open: 'open',
  Tasked: 'tasked',
  Decided: 'decided',
  Principled: 'principled',
  Discussing: 'discussing',
  NotDoing: 'not_doing',
  Watching: 'watching',
  /** 10db saw the project already has what the finding asks for. */
  Done: 'done',
} as const;
export type FindingState = (typeof FindingState)[keyof typeof FindingState];

/** What a source is: a primary document the run fetched, a lead (a post or a summary), or the builder's own. */
export const SourceRole = { Primary: 'primary', Lead: 'lead', Yours: 'yours' } as const;
export type SourceRole = (typeof SourceRole)[keyof typeof SourceRole];

export const SetAsideReason = {
  AlreadyDecided: 'already_decided',
  NotInStack: 'not_in_stack',
  SingleSource: 'single_source',
  Other: 'other',
} as const;
export type SetAsideReason = (typeof SetAsideReason)[keyof typeof SetAsideReason];

/** The longest a run's input may be: a pasted report. */
export const RESEARCH_INPUT_MAX = 100_000;
/** The longest a report's brief may be. */
export const REPORT_BRIEF_MAX = 1200;

/** A source or claim address: https only, so a finding never carries a link another scheme could run. */
export const HttpsUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'A source url must be an https address');

export const FindingSource = z.strictObject({
  url: HttpsUrl,
  title: z.string().trim().min(1).max(300),
  kind: z.enum(SourceRole),
  date: z.string().trim().min(1).max(40).optional(),
});
export type FindingSource = z.infer<typeof FindingSource>;

const Text = (max: number) => z.string().trim().min(1).max(max);

/** The longest a report's name, a principle a finding proposes, and a decision's question and choice may be. */
export const REPORT_NAME_MAX = 80;
export const PROPOSED_PRINCIPLE_MAX = 300;
const PROPOSED_QUESTION_MAX = 200;
const PROPOSED_CHOICE_MAX = 300;

/** A decision a finding proposes, already written for the builder to record. */
export const ProposedDecision = z.strictObject({
  question: z.string(),
  choice: z.string(),
});
export type ProposedDecision = z.infer<typeof ProposedDecision>;

/** One finding as the agent files it. */
export const FileReportFinding = z.strictObject({
  verdict: z.enum(FindingVerdict),
  title: Text(200),
  lenses: z.array(z.enum(FindingLens)).max(6),
  size: z.enum(FindingSize),
  confidence: z.enum(FindingConfidence),
  whatChanged: Text(1500),
  whereItTouches: Text(1500),
  ifYouDo: Text(1500),
  ifYouDont: Text(1500),
  nextStep: Text(1000),
  evidencePaths: z.array(z.string().trim().min(1).max(500)).max(30),
  projectId: ProjectId.optional(),
  sources: z.array(FindingSource).max(20),
  /** A lasting rule the finding teaches, when it teaches one: Keep as Principle's statement. */
  principle: Text(PROPOSED_PRINCIPLE_MAX).optional(),
  /** A choice the finding asks the builder to make, when it asks one: Record a Decision's question and answer. */
  decision: z
    .strictObject({ question: Text(PROPOSED_QUESTION_MAX), choice: Text(PROPOSED_CHOICE_MAX) })
    .optional(),
});
export type FileReportFinding = z.infer<typeof FileReportFinding>;

export const ReportClaim = z.strictObject({
  claim: Text(500),
  url: HttpsUrl,
  /** When the run saw it; 10db fills it when the agent leaves it out. */
  seenAt: z.iso.datetime().optional(),
});
export type ReportClaim = z.infer<typeof ReportClaim>;

/** A claim as stored, with the time the run saw it. */
export const StoredClaim = ReportClaim.extend({ seenAt: z.iso.datetime() });
export type StoredClaim = z.infer<typeof StoredClaim>;

export const ReportSetAside = z.strictObject({
  title: Text(200),
  reason: z.enum(SetAsideReason),
  note: z.string().trim().max(600),
});
export type ReportSetAside = z.infer<typeof ReportSetAside>;

export const ACT_NEEDS_PRIMARY_SOURCE =
  'An act finding needs at least one primary source the run fetched. Cite one, or make the finding a try or a watch.';

/** The report a Radar run files, once: `file_report`'s input. An act finding must cite a primary source. */
export const FileReportInput = z
  .strictObject({
    /** What the report covers, in a few words; the rail, Home and the title show it. Required, so a run that
     * leaves it out is refused and files again with one. */
    name: Text(REPORT_NAME_MAX),
    brief: Text(REPORT_BRIEF_MAX),
    findings: z.array(FileReportFinding).max(40),
    claims: z.array(ReportClaim).max(100),
    setAside: z.array(ReportSetAside).max(60),
  })
  .superRefine((report, ctx) => {
    report.findings.forEach((finding, index) => {
      if (
        finding.verdict === FindingVerdict.Act &&
        !finding.sources.some((source) => source.kind === SourceRole.Primary)
      ) {
        ctx.addIssue({
          code: 'custom',
          message: ACT_NEEDS_PRIMARY_SOURCE,
          path: ['findings', index, 'sources'],
        });
      }
    });
  });
export type FileReportInput = z.infer<typeof FileReportInput>;

/** The projects a run reads: every active project at run time, or the ones named. */
export const ResearchProjects = z.union([
  z.strictObject({ all: z.literal(true) }),
  z.strictObject({ ids: z.array(ProjectId).min(1).max(50) }),
]);
export type ResearchProjects = z.infer<typeof ResearchProjects>;

/** `POST /radar/runs`. */
export const StartResearchRunBody = z.strictObject({
  text: z.string().trim().min(1).max(RESEARCH_INPUT_MAX),
  projects: ResearchProjects,
  /** The model and effort the run launches on; left out or null, the account's default. */
  model: z.string().min(1).max(200).nullable().optional(),
  effort: z.enum(Effort).nullable().optional(),
  /** The account the run is billed to, as a topic's own; left out or null, the daemon resolves it. */
  accountId: AccountId.nullable().optional(),
});
export type StartResearchRunBody = z.infer<typeof StartResearchRunBody>;

export const ReportTally = z.strictObject({
  act: z.int().nonnegative(),
  try: z.int().nonnegative(),
  watch: z.int().nonnegative(),
  /** Findings not yet triaged. */
  open: z.int().nonnegative(),
});
export type ReportTally = z.infer<typeof ReportTally>;

export const ResearchRunDto = z.strictObject({
  id: ResearchRunId,
  /** What the report is called: the run's own name, or the builder's rename; null until either. */
  name: z.string().nullable(),
  /** The model and effort the run was asked to use; null is the account's default. */
  model: z.string().nullable(),
  effort: z.enum(Effort).nullable(),
  trigger: z.enum(ResearchTrigger),
  input: z.string(),
  /** The projects the run read; every active one when `allProjects`. */
  projectIds: z.array(ProjectId),
  allProjects: z.boolean(),
  /** Where its findings' Knowledge goes. */
  target: KnowledgeTarget,
  accountId: z.string().nullable(),
  /** The topic that made the run; null for Check, and once its topic is deleted. */
  topicId: ResearchTopicId.nullable(),
  /** When a one-off check was archived; null while the rail and Home show it. */
  archivedAt: z.iso.datetime().nullable(),
  /** The chat Discuss Report opened about the report, while it stays; null before the builder asks. */
  discussionChatId: ChatId.nullable(),
  state: z.enum(ResearchRunState),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  /** Why a run failed or was cut short. */
  error: z.string().nullable(),
  searchMode: z.enum(ResearchSearchMode),
  /** The session that ran it. */
  conversationId: ConversationId.nullable(),
  /** The filed report's one paragraph; null until filed. */
  brief: z.string().nullable(),
  claims: z.array(StoredClaim),
  setAside: z.array(ReportSetAside),
  tokens: z.int().nonnegative().nullable(),
  /** What the report header says about the run's reach; null when it had full web search. */
  searchNote: z.string().nullable(),
  tally: ReportTally,
  /** Act and Try findings not yet triaged: what Ready to Read counts. */
  openActTry: z.int().nonnegative(),
  /** Act and Try findings not yet triaged, apart. */
  openAct: z.int().nonnegative(),
  openTry: z.int().nonnegative(),
  /** How many distinct sources the findings cite. */
  sourcesRead: z.int().nonnegative(),
});
export type ResearchRunDto = z.infer<typeof ResearchRunDto>;

export const ResearchFindingDto = z.strictObject({
  id: ResearchFindingId,
  runId: ResearchRunId,
  verdict: z.enum(FindingVerdict),
  title: z.string(),
  lenses: z.array(z.enum(FindingLens)),
  size: z.enum(FindingSize),
  confidence: z.enum(FindingConfidence),
  whatChanged: z.string(),
  whereItTouches: z.string(),
  ifYouDo: z.string(),
  ifYouDont: z.string(),
  nextStep: z.string(),
  evidencePaths: z.array(z.string()),
  projectId: ProjectId.nullable(),
  sources: z.array(FindingSource),
  /** The principle the run proposed for this finding; null when it proposed none. */
  proposedPrinciple: z.string().nullable(),
  proposedDecision: ProposedDecision.nullable(),
  state: z.enum(FindingState),
  taskId: TaskId.nullable(),
  decisionId: DecisionId.nullable(),
  principleId: PrincipleId.nullable(),
  chatId: ChatId.nullable(),
  reopenWhen: z.string().nullable(),
  actedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type ResearchFindingDto = z.infer<typeof ResearchFindingDto>;

/** `GET /radar/runs/:id`: a run and its findings. */
export const ResearchRunDetailDto = z.strictObject({
  run: ResearchRunDto,
  findings: z.array(ResearchFindingDto),
});
export type ResearchRunDetailDto = z.infer<typeof ResearchRunDetailDto>;

/** `GET /radar/runs`: newest first, archived one-off checks left out. */
export const ResearchRunListDto = z.strictObject({ runs: z.array(ResearchRunDto) });
export type ResearchRunListDto = z.infer<typeof ResearchRunListDto>;

/** `PATCH /radar/runs/:id`: the builder's name for a report. */
export const RunRenameBody = z.strictObject({ name: Text(REPORT_NAME_MAX) });
export type RunRenameBody = z.infer<typeof RunRenameBody>;

/** `POST /radar/findings/:id/task`. */
export const FindingTaskBody = z.strictObject({
  projectId: ProjectId,
  /** Each defaults from the finding (`findingTaskDefaults`) when left out. */
  title: Text(200).optional(),
  criteria: z.array(Text(500)).min(1).max(20).optional(),
  area: Text(100).optional(),
});
export type FindingTaskBody = z.infer<typeof FindingTaskBody>;

/** `POST /radar/findings/:id/not-doing`. */
export const FindingNotDoingBody = z.strictObject({
  reason: Text(2000),
  reopenWhen: z.string().trim().min(1).max(500).optional(),
});
export type FindingNotDoingBody = z.infer<typeof FindingNotDoingBody>;

/** `POST /radar/findings/:id/discuss`: the project to discuss it in; one of the run's, else the finding's own. */
export const FindingDiscussBody = z.strictObject({ projectId: ProjectId.optional() });
export type FindingDiscussBody = z.infer<typeof FindingDiscussBody>;

/** `POST /radar/runs/:id/discuss`: the project to discuss the whole report in; one of the run's, else its first. */
export const ReportDiscussBody = z.strictObject({ projectId: ProjectId.optional() });
export type ReportDiscussBody = z.infer<typeof ReportDiscussBody>;

/** The Plan chat a report's discussion opened. */
export const ReportDiscussDto = z.strictObject({ chatId: ChatId });
export type ReportDiscussDto = z.infer<typeof ReportDiscussDto>;

/** `POST /radar/findings/:id/decision`: a decision the finding proposed, as the builder confirmed or edited it. */
export const FindingDecisionBody = z.strictObject({
  question: Text(PROPOSED_QUESTION_MAX),
  choice: Text(PROPOSED_CHOICE_MAX),
  rationale: Text(2000),
});
export type FindingDecisionBody = z.infer<typeof FindingDecisionBody>;

/** `POST /radar/findings/:id/principle`. */
export const FindingPrincipleBody = z.strictObject({
  kind: z.enum(['belief', 'heuristic']),
  statement: z.string().trim().min(1).max(500),
});
export type FindingPrincipleBody = z.infer<typeof FindingPrincipleBody>;

/** What a triage action that makes a record answers: the finding as it now stands. */
export const FindingTriageDto = z.strictObject({ finding: ResearchFindingDto });
export type FindingTriageDto = z.infer<typeof FindingTriageDto>;

/** `GET /tasks/:id/radar-finding`: the finding a task was made from, and its report. */
export const TaskRadarFindingDto = z
  .strictObject({ finding: ResearchFindingDto, run: ResearchRunDto })
  .nullable();
export type TaskRadarFindingDto = z.infer<typeof TaskRadarFindingDto>;

/** `research.run_changed` and `research.finding_changed`. */
export const ResearchRunChangedData = z.strictObject({ runId: ResearchRunId });
export type ResearchRunChangedData = z.infer<typeof ResearchRunChangedData>;
export const ResearchFindingChangedData = z.strictObject({
  findingId: ResearchFindingId,
  runId: ResearchRunId,
});
export type ResearchFindingChangedData = z.infer<typeof ResearchFindingChangedData>;

/** The `via` a Knowledge record made from a finding carries, so its provenance can name the finding. */
export const RADAR_VIA = 'radar';

/**
 * What a report says about what limited it, in the builder's words; null when the run could search and read the
 * web, as on a Claude or ChatGPT account with web on.
 */
export function searchNote(mode: ResearchSearchMode): string | null {
  switch (mode) {
    case ResearchSearchMode.Web:
    case ResearchSearchMode.CodexLive:
      return null;
    case ResearchSearchMode.FetchOnly:
      return "This account can't search the web, so the report used the pages you gave it and your project's files.";
    case ResearchSearchMode.None:
      return "This account has no web access, so the report used only what you pasted and your project's files.";
  }
}
