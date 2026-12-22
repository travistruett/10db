import {
  ConflictError,
  EventType,
  FindingState,
  FindingVerdict,
  KnowledgeScope,
  mintId,
  NotFoundError,
  ResearchRunState,
  searchNote,
  type AccountId,
  type ChatId,
  type ConversationId,
  type DecisionId,
  type Effort,
  type FileReportInput,
  type KnowledgeTarget,
  type PrincipleId,
  type ProjectId,
  type ResearchFindingDto,
  type ResearchFindingId,
  type ResearchRunDto,
  type ResearchRunId,
  type ResearchSearchMode,
  type ResearchTopicId,
  type ResearchTrigger,
  type TaskId,
} from '@10db/contracts';
import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull } from 'drizzle-orm';
import * as schema from '../schema';
import { ofActiveProject } from './projects';
import type { DbReader, WriteContext } from './store';

// Radar (~/Agents/notes/10db/specs/2026-11-30-10db-radar-design.md): runs, the report each files and the
// findings the builder triages. A run settles once; a finding is triaged once.

export type ResearchRunRow = typeof schema.researchRuns.$inferSelect;
export type ResearchFindingRow = typeof schema.researchFindings.$inferSelect;

function emitRun(w: WriteContext, runId: ResearchRunId): void {
  w.emit({
    type: EventType.ResearchRunChanged,
    entityType: 'research_run',
    entityId: runId,
    data: { runId },
  });
}

function emitFinding(w: WriteContext, finding: ResearchFindingRow): void {
  w.emit({
    type: EventType.ResearchFindingChanged,
    entityType: 'research_finding',
    entityId: finding.id,
    data: { findingId: finding.id, runId: finding.runId },
  });
}

function targetOf(row: ResearchRunRow): KnowledgeTarget {
  return row.targetScope === KnowledgeScope.Project && row.targetProjectId !== null
    ? { scope: KnowledgeScope.Project, projectId: row.targetProjectId }
    : { scope: KnowledgeScope.You };
}

export function toResearchFindingDto(row: ResearchFindingRow): ResearchFindingDto {
  return {
    id: row.id,
    runId: row.runId,
    verdict: row.verdict,
    title: row.title,
    lenses: row.lenses,
    size: row.size,
    confidence: row.confidence,
    whatChanged: row.whatChanged,
    whereItTouches: row.whereItTouches,
    ifYouDo: row.ifYouDo,
    ifYouDont: row.ifYouDont,
    nextStep: row.nextStep,
    evidencePaths: row.evidencePaths,
    projectId: row.projectId,
    sources: row.sources,
    proposedPrinciple: row.proposedPrinciple,
    proposedDecision: row.proposedDecision,
    state: row.state,
    taskId: row.taskId,
    decisionId: row.decisionId,
    principleId: row.principleId,
    chatId: row.chatId,
    reopenWhen: row.reopenWhen,
    actedAt: row.actedAt,
    createdAt: row.createdAt,
  };
}

export function toResearchRunDto(
  row: ResearchRunRow,
  findings: ResearchFindingRow[],
): ResearchRunDto {
  const count = (verdict: FindingVerdict) => findings.filter((f) => f.verdict === verdict).length;
  const open = (verdict: FindingVerdict) =>
    findings.filter(
      (f) =>
        f.verdict === verdict &&
        (f.state === FindingState.Open || f.state === FindingState.Discussing),
    ).length;
  return {
    id: row.id,
    name: row.name,
    model: row.model,
    effort: row.effort,
    trigger: row.trigger,
    input: row.input,
    projectIds: row.projectIds,
    allProjects: row.allProjects,
    target: targetOf(row),
    accountId: row.accountId,
    topicId: row.topicId,
    archivedAt: row.archivedAt,
    discussionChatId: row.discussionChatId,
    state: row.state,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    error: row.error,
    searchMode: row.searchMode,
    conversationId: row.conversationId,
    brief: row.brief,
    claims: row.claims,
    setAside: row.setAside,
    tokens: row.tokens,
    searchNote: searchNote(row.searchMode),
    tally: {
      act: count(FindingVerdict.Act),
      try: count(FindingVerdict.Try),
      watch: count(FindingVerdict.Watch),
      open: findings.filter((f) => f.state === FindingState.Open).length,
    },
    openActTry: open(FindingVerdict.Act) + open(FindingVerdict.Try),
    openAct: open(FindingVerdict.Act),
    openTry: open(FindingVerdict.Try),
    sourcesRead: new Set(findings.flatMap((f) => f.sources.map((s) => s.url))).size,
  };
}

export interface NewResearchRun {
  readonly trigger: ResearchTrigger;
  readonly input: string;
  readonly projectIds: ProjectId[];
  readonly allProjects: boolean;
  readonly target: KnowledgeTarget;
  readonly searchMode: ResearchSearchMode;
  /** The topic that made the run, when one did. */
  readonly topicId?: ResearchTopicId;
  /** The model and effort the run launches on; null or left out is the account's default. */
  readonly model?: string | null;
  readonly effort?: Effort | null;
  /** The account the run is billed to, when the builder chose one; null or left out is resolved at launch. */
  readonly accountId?: AccountId | null;
}

/** A run, Queued. */
export function insertResearchRun(w: WriteContext, input: NewResearchRun): ResearchRunRow {
  const row = w.tx
    .insert(schema.researchRuns)
    .values({
      id: mintId('ResearchRun'),
      trigger: input.trigger,
      input: input.input,
      projectIds: input.projectIds,
      allProjects: input.allProjects,
      targetScope: input.target.scope,
      targetProjectId:
        input.target.scope === KnowledgeScope.Project ? input.target.projectId : null,
      accountId: input.accountId ?? null,
      model: input.model ?? null,
      effort: input.effort ?? null,
      topicId: input.topicId ?? null,
      state: ResearchRunState.Queued,
      startedAt: w.now,
      searchMode: input.searchMode,
      claims: [],
      setAside: [],
      createdAt: w.now,
      updatedAt: w.now,
    })
    .returning()
    .get();
  emitRun(w, row.id);
  return row;
}

export function getResearchRun(db: DbReader, id: ResearchRunId): ResearchRunRow | null {
  return db.select().from(schema.researchRuns).where(eq(schema.researchRuns.id, id)).get() ?? null;
}

export function requireResearchRun(db: DbReader, id: ResearchRunId): ResearchRunRow {
  const row = getResearchRun(db, id);
  if (row === null) throw new NotFoundError('Radar run', id);
  return row;
}

/** Runs newest first, each with its tally; archived runs are left out (search still finds them). */
export function listResearchRuns(db: DbReader, limit = 100): ResearchRunDto[] {
  const rows = db
    .select()
    .from(schema.researchRuns)
    .where(isNull(schema.researchRuns.archivedAt))
    .orderBy(desc(schema.researchRuns.startedAt), desc(schema.researchRuns.id))
    .limit(limit)
    .all();
  if (rows.length === 0) return [];
  const findings = db
    .select()
    .from(schema.researchFindings)
    .where(
      inArray(
        schema.researchFindings.runId,
        rows.map((r) => r.id),
      ),
    )
    .all();
  return rows.map((row) =>
    toResearchRunDto(
      row,
      findings.filter((f) => f.runId === row.id),
    ),
  );
}

export function listResearchFindings(db: DbReader, runId: ResearchRunId): ResearchFindingRow[] {
  return db
    .select()
    .from(schema.researchFindings)
    .where(eq(schema.researchFindings.runId, runId))
    .orderBy(asc(schema.researchFindings.position))
    .all();
}

/** The ids of runs that have not settled: Queued or Running. */
export function listUnsettledResearchRuns(db: DbReader): ResearchRunId[] {
  return db
    .select({ id: schema.researchRuns.id })
    .from(schema.researchRuns)
    .where(inArray(schema.researchRuns.state, [ResearchRunState.Queued, ResearchRunState.Running]))
    .all()
    .map((r) => r.id);
}

export function getResearchFinding(db: DbReader, id: ResearchFindingId): ResearchFindingRow | null {
  return (
    db.select().from(schema.researchFindings).where(eq(schema.researchFindings.id, id)).get() ??
    null
  );
}

export function requireResearchFinding(db: DbReader, id: ResearchFindingId): ResearchFindingRow {
  const row = getResearchFinding(db, id);
  if (row === null) throw new NotFoundError('Radar finding', id);
  return row;
}

/** The finding a task was made from, or null when it came from anywhere else. */
export function researchFindingForTask(db: DbReader, taskId: TaskId): ResearchFindingRow | null {
  return (
    db
      .select()
      .from(schema.researchFindings)
      .where(eq(schema.researchFindings.taskId, taskId))
      .get() ?? null
  );
}

export function researchRunOfConversation(
  db: DbReader,
  conversationId: ConversationId,
): ResearchRunRow | null {
  return (
    db
      .select()
      .from(schema.researchRuns)
      .where(eq(schema.researchRuns.conversationId, conversationId))
      .get() ?? null
  );
}

/** A Queued run now has its session: Running, with the account and the reach it was given. */
export function markResearchRunRunning(
  w: WriteContext,
  id: ResearchRunId,
  input: {
    readonly conversationId: ConversationId;
    readonly accountId: AccountId;
    readonly searchMode: ResearchSearchMode;
  },
): void {
  const run = requireResearchRun(w.tx, id);
  if (run.state !== ResearchRunState.Queued && run.state !== ResearchRunState.Running) return;
  w.tx
    .update(schema.researchRuns)
    .set({
      state: ResearchRunState.Running,
      conversationId: input.conversationId,
      accountId: input.accountId,
      searchMode: input.searchMode,
      updatedAt: w.now,
    })
    .where(eq(schema.researchRuns.id, id))
    .run();
  emitRun(w, id);
}

/**
 * Archives a settled one-off check, or brings it back. Nothing is deleted: the report stays readable and
 * searchable. A run still going, or one a topic made, is refused with the reason.
 */
export function setResearchRunArchived(
  w: WriteContext,
  id: ResearchRunId,
  archived: boolean,
): ResearchRunRow {
  const run = requireResearchRun(w.tx, id);
  if (run.topicId !== null)
    throw new ConflictError('Only a one-off check can be archived, not a topic’s run.');
  if (archived && !isSettled(run))
    throw new ConflictError('A check that is still running cannot be archived.');
  if ((run.archivedAt !== null) === archived) return run;
  const row = w.tx
    .update(schema.researchRuns)
    .set({ archivedAt: archived ? w.now : null, updatedAt: w.now })
    .where(eq(schema.researchRuns.id, id))
    .returning()
    .get();
  emitRun(w, id);
  return row;
}

/** Records the chat Discuss Report opened about a report, which Discuss returns while the chat is open. */
export function setResearchRunDiscussion(
  w: WriteContext,
  id: ResearchRunId,
  chatId: ChatId,
): ResearchRunRow {
  return w.tx
    .update(schema.researchRuns)
    .set({ discussionChatId: chatId, updatedAt: w.now })
    .where(eq(schema.researchRuns.id, id))
    .returning()
    .get();
}

/** The builder's name for a report, whatever the run filed. */
export function renameResearchRun(
  w: WriteContext,
  id: ResearchRunId,
  name: string,
): ResearchRunRow {
  requireResearchRun(w.tx, id);
  const row = w.tx
    .update(schema.researchRuns)
    .set({ name, updatedAt: w.now })
    .where(eq(schema.researchRuns.id, id))
    .returning()
    .get();
  emitRun(w, id);
  return row;
}

function isSettled(run: ResearchRunRow): boolean {
  return (
    run.state === ResearchRunState.Filed ||
    run.state === ResearchRunState.Failed ||
    run.state === ResearchRunState.CutShort
  );
}

/**
 * Stores a report and its findings and settles the run `filed`, in the caller's write. A run that has
 * already settled refuses a second report.
 */
export function fileResearchReport(
  w: WriteContext,
  id: ResearchRunId,
  report: FileReportInput,
): ResearchFindingRow[] {
  const run = requireResearchRun(w.tx, id);
  if (isSettled(run)) throw new ConflictError('This run has already ended');
  w.tx
    .update(schema.researchRuns)
    .set({
      state: ResearchRunState.Filed,
      endedAt: w.now,
      // A name the builder gave while the run worked stays.
      name: run.name ?? report.name,
      brief: report.brief,
      claims: report.claims.map((c) => ({ ...c, seenAt: c.seenAt ?? w.now })),
      setAside: report.setAside,
      updatedAt: w.now,
    })
    .where(eq(schema.researchRuns.id, id))
    .run();
  const rows = report.findings.map(({ principle, decision, ...findingFields }, position) =>
    w.tx
      .insert(schema.researchFindings)
      .values({
        id: mintId('ResearchFinding'),
        runId: id,
        position,
        ...findingFields,
        projectId: findingFields.projectId ?? null,
        proposedPrinciple: principle ?? null,
        proposedDecision: decision ?? null,
        state: FindingState.Open,
        taskId: null,
        decisionId: null,
        principleId: null,
        chatId: null,
        reopenWhen: null,
        actedAt: null,
        createdAt: w.now,
        updatedAt: w.now,
      })
      .returning()
      .get(),
  );
  emitRun(w, id);
  return rows;
}

/** Settles a run that did not file, `failed` with its reason. A run already settled stays as it is. */
export function failResearchRun(w: WriteContext, id: ResearchRunId, reason: string): boolean {
  const run = requireResearchRun(w.tx, id);
  if (isSettled(run)) return false;
  w.tx
    .update(schema.researchRuns)
    .set({ state: ResearchRunState.Failed, endedAt: w.now, error: reason, updatedAt: w.now })
    .where(eq(schema.researchRuns.id, id))
    .run();
  emitRun(w, id);
  return true;
}

/** Adds a turn's tokens to the run's total. */
export function addResearchRunTokens(w: WriteContext, id: ResearchRunId, tokens: number): void {
  const run = requireResearchRun(w.tx, id);
  w.tx
    .update(schema.researchRuns)
    .set({ tokens: (run.tokens ?? 0) + tokens, updatedAt: w.now })
    .where(eq(schema.researchRuns.id, id))
    .run();
  // The report's byline shows the count, so a screen reads it again; the caller throttles how often.
  emitRun(w, id);
}

/** What a triage action records on the finding. */
export type FindingTriage =
  | { readonly state: typeof FindingState.Tasked; readonly taskId: TaskId }
  | {
      readonly state: typeof FindingState.NotDoing;
      readonly decisionId: DecisionId;
      readonly reopenWhen: string | null;
    }
  | {
      readonly state: typeof FindingState.Decided;
      readonly decisionId: DecisionId;
      readonly reopenWhen: null;
    }
  | { readonly state: typeof FindingState.Principled; readonly principleId: PrincipleId }
  | { readonly state: typeof FindingState.Discussing; readonly chatId: ChatId };

/** Moves an open finding to its triaged state; a finding already triaged is a `ConflictError`. */
export function triageResearchFinding(
  w: WriteContext,
  id: ResearchFindingId,
  triage: FindingTriage,
): ResearchFindingRow {
  const finding = requireResearchFinding(w.tx, id);
  if (finding.state !== FindingState.Open && finding.state !== FindingState.Discussing)
    throw new ConflictError('This finding has already been acted on');
  const row = w.tx
    .update(schema.researchFindings)
    .set({
      state: triage.state,
      // Only what this action made is written; links from an earlier action stay for history.
      ...('taskId' in triage ? { taskId: triage.taskId } : {}),
      ...('decisionId' in triage
        ? { decisionId: triage.decisionId, reopenWhen: triage.reopenWhen }
        : {}),
      ...('principleId' in triage ? { principleId: triage.principleId } : {}),
      ...('chatId' in triage ? { chatId: triage.chatId } : {}),
      actedAt: w.now,
      updatedAt: w.now,
    })
    .where(eq(schema.researchFindings.id, id))
    .returning()
    .get();
  emitFinding(w, row);
  emitRun(w, row.runId);
  return row;
}

/** Settles an open finding the project already has, without the builder: false when it is no longer open. */
export function settleDoneFinding(w: WriteContext, id: ResearchFindingId): boolean {
  if (requireResearchFinding(w.tx, id).state !== FindingState.Open) return false;
  const row = w.tx
    .update(schema.researchFindings)
    .set({ state: FindingState.Done, actedAt: w.now, updatedAt: w.now })
    .where(eq(schema.researchFindings.id, id))
    .returning()
    .get();
  emitFinding(w, row);
  emitRun(w, row.runId);
  return true;
}

/**
 * The open findings about a project that nothing was ever done with, of reports not archived: what a check of the
 * project may settle. A finding the builder reopened keeps its `actedAt`, so it is left to them.
 */
export function listUntouchedFindings(db: DbReader): ResearchFindingRow[] {
  return db
    .select(getTableColumns(schema.researchFindings))
    .from(schema.researchFindings)
    .innerJoin(schema.researchRuns, eq(schema.researchRuns.id, schema.researchFindings.runId))
    .where(
      and(
        isNull(schema.researchRuns.archivedAt),
        eq(schema.researchFindings.state, FindingState.Open),
        isNull(schema.researchFindings.actedAt),
        isNotNull(schema.researchFindings.projectId),
        ofActiveProject(schema.researchFindings.projectId),
      ),
    )
    .orderBy(asc(schema.researchFindings.id))
    .all();
}

/**
 * Moves a triaged finding back to open. The task, decision or principle it made stays, and the finding keeps
 * its links for history; only its state changes.
 */
export function reopenResearchFinding(w: WriteContext, id: ResearchFindingId): ResearchFindingRow {
  const finding = requireResearchFinding(w.tx, id);
  if (finding.state === FindingState.Open) throw new ConflictError('This finding is already open');
  const row = w.tx
    .update(schema.researchFindings)
    .set({ state: FindingState.Open, updatedAt: w.now })
    .where(eq(schema.researchFindings.id, id))
    .returning()
    .get();
  emitFinding(w, row);
  emitRun(w, row.runId);
  return row;
}
