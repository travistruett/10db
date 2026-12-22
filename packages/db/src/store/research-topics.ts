import {
  EventType,
  FindingState,
  FindingVerdict,
  InvalidError,
  mintId,
  NotFoundError,
  ResearchRunState,
  TOPIC_SAVE_NEEDS,
  TopicEvery,
  TopicState,
  type ChatId,
  type ResearchFindingDto,
  type ResearchProjects,
  type ResearchRunDto,
  type ResearchTopicDto,
  type ResearchTopicId,
  type ResearchTopicPatch,
  type StoredClaim,
  type TopicRhythm,
} from '@10db/contracts';
import { and, asc, desc, eq, inArray, isNotNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import * as schema from '../schema';
import {
  toResearchFindingDto,
  toResearchRunDto,
  type ResearchFindingRow,
  type ResearchRunRow,
} from './research';
import type { DbReader, WriteContext } from './store';

// Radar topics (~/Agents/notes/10db/specs/2026-11-30-10db-radar-design.md, "M2"): a topic is written as a draft,
// saved to run on its rhythm, and removed without taking the runs it made.

export type ResearchTopicRow = typeof schema.researchTopics.$inferSelect;

function emitTopic(w: WriteContext, id: ResearchTopicId): void {
  w.emit({
    type: EventType.ResearchTopicChanged,
    entityType: 'research_topic',
    entityId: id,
    data: { topicId: id },
  });
}

function lastRunAtOf(runs: readonly ResearchRunRow[]): string | null {
  let latest: string | null = null;
  for (const run of runs) if (latest === null || run.startedAt > latest) latest = run.startedAt;
  return latest;
}

export function toResearchTopicDto(
  row: ResearchTopicRow,
  runs: readonly ResearchRunRow[],
  findings: readonly ResearchFindingRow[],
): ResearchTopicDto {
  return {
    id: row.id,
    state: row.state,
    name: row.name,
    objective: row.objective,
    projects: row.projects,
    measures: row.measures,
    reads: row.reads,
    exclusions: row.exclusions,
    sources: row.sources,
    rhythm: row.rhythm,
    accountId: row.accountId,
    capTokens: row.capTokens,
    tellMe: row.tellMe,
    model: row.model,
    effort: row.effort,
    lastRunAt: lastRunAtOf(runs),
    nextDueAt: row.state === TopicState.Active ? row.nextDueAt : null,
    releaseSeen: row.releaseSeen,
    releaseCheckedAt: row.releaseCheckedAt,
    releaseError: row.releaseError,
    actedOn: {
      acted: findings.filter(
        (f) =>
          f.state !== FindingState.Open &&
          f.state !== FindingState.Discussing &&
          f.state !== FindingState.Done,
      ).length,
      shown: findings.length,
    },
    chatId: row.chatId,
    createdAt: row.createdAt,
  };
}

export function getResearchTopic(db: DbReader, id: ResearchTopicId): ResearchTopicRow | null {
  return (
    db.select().from(schema.researchTopics).where(eq(schema.researchTopics.id, id)).get() ?? null
  );
}

export function requireResearchTopic(db: DbReader, id: ResearchTopicId): ResearchTopicRow {
  const row = getResearchTopic(db, id);
  if (row === null) throw new NotFoundError('Radar topic', id);
  return row;
}

function runsOfTopics(db: DbReader, ids: readonly ResearchTopicId[]): ResearchRunRow[] {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(schema.researchRuns)
    .where(inArray(schema.researchRuns.topicId, [...ids]))
    .orderBy(desc(schema.researchRuns.startedAt), desc(schema.researchRuns.id))
    .all();
}

function findingsOfRuns(db: DbReader, runs: readonly ResearchRunRow[]): ResearchFindingRow[] {
  if (runs.length === 0) return [];
  return db
    .select()
    .from(schema.researchFindings)
    .where(
      inArray(
        schema.researchFindings.runId,
        runs.map((r) => r.id),
      ),
    )
    .orderBy(asc(schema.researchFindings.position))
    .all();
}

/** Every topic, newest first, each with its last run and its acted-on count. */
export function listResearchTopics(db: DbReader): ResearchTopicDto[] {
  const rows = db
    .select()
    .from(schema.researchTopics)
    .orderBy(desc(schema.researchTopics.createdAt), desc(schema.researchTopics.id))
    .all();
  const runs = runsOfTopics(
    db,
    rows.map((r) => r.id),
  );
  const findings = findingsOfRuns(db, runs);
  return rows.map((row) => {
    const own = runs.filter((r) => r.topicId === row.id);
    const ids = new Set(own.map((r) => r.id));
    return toResearchTopicDto(
      row,
      own,
      findings.filter((f) => ids.has(f.runId)),
    );
  });
}

/** A topic and its runs, newest first. */
export function researchTopicDetail(
  db: DbReader,
  id: ResearchTopicId,
): { topic: ResearchTopicDto; runs: ResearchRunDto[] } {
  const row = requireResearchTopic(db, id);
  const runs = runsOfTopics(db, [id]);
  const findings = findingsOfRuns(db, runs);
  return {
    topic: toResearchTopicDto(row, runs, findings),
    runs: runs.map((run) =>
      toResearchRunDto(
        run,
        findings.filter((f) => f.runId === run.id),
      ),
    ),
  };
}

export interface NewTopicDraft {
  readonly projects: ResearchProjects;
  readonly chatId: ChatId | null;
}

/** An empty draft over the chosen projects. */
export function insertTopicDraft(w: WriteContext, input: NewTopicDraft): ResearchTopicRow {
  const row = w.tx
    .insert(schema.researchTopics)
    .values({
      id: mintId('ResearchTopic'),
      state: TopicState.Draft,
      name: '',
      objective: '',
      projects: input.projects,
      measures: [],
      reads: [],
      exclusions: [],
      sources: [],
      rhythm: null,
      accountId: null,
      capTokens: null,
      tellMe: null,
      nextDueAt: null,
      chatId: input.chatId,
      createdAt: w.now,
      updatedAt: w.now,
    })
    .returning()
    .get();
  emitTopic(w, row.id);
  return row;
}

/** Links the conversation that fills a draft. */
export function setTopicChat(w: WriteContext, id: ResearchTopicId, chatId: ChatId): void {
  w.tx
    .update(schema.researchTopics)
    .set({ chatId, updatedAt: w.now })
    .where(eq(schema.researchTopics.id, id))
    .run();
  emitTopic(w, id);
}

/** What a rhythm watches, as a key; its count level is a setting, not another thing watched. */
function watched(rhythm: TopicRhythm | null): string | null {
  return rhythm !== null && rhythm.every === TopicEvery.OnRelease
    ? `${rhythm.release.source}:${rhythm.release.name}`
    : null;
}

/**
 * Writes the fields of a patch. A change to the rhythm moves an active topic's next due time to `nextDueAt`,
 * which the caller computes from the new rhythm; the topic's other fields never touch the schedule.
 */
export function patchResearchTopic(
  w: WriteContext,
  id: ResearchTopicId,
  patch: ResearchTopicPatch,
  nextDueAt: string | null | undefined,
): ResearchTopicRow {
  const before = requireResearchTopic(w.tx, id);
  // A topic that watches something else has seen nothing of it yet.
  const watchChanged =
    patch.rhythm !== undefined && watched(patch.rhythm) !== watched(before.rhythm);
  const row = w.tx
    .update(schema.researchTopics)
    .set({
      ...(watchChanged
        ? { releaseSeen: null, releaseFrom: null, releaseCheckedAt: null, releaseError: null }
        : {}),
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.objective === undefined ? {} : { objective: patch.objective }),
      ...(patch.projects === undefined ? {} : { projects: patch.projects }),
      ...(patch.measures === undefined ? {} : { measures: patch.measures }),
      ...(patch.reads === undefined ? {} : { reads: patch.reads }),
      ...(patch.exclusions === undefined ? {} : { exclusions: patch.exclusions }),
      ...(patch.sources === undefined ? {} : { sources: patch.sources }),
      ...(patch.rhythm === undefined ? {} : { rhythm: patch.rhythm }),
      ...(patch.accountId === undefined ? {} : { accountId: patch.accountId }),
      ...(patch.capTokens === undefined ? {} : { capTokens: patch.capTokens }),
      ...(patch.tellMe === undefined ? {} : { tellMe: patch.tellMe }),
      ...(patch.model === undefined ? {} : { model: patch.model }),
      ...(patch.effort === undefined ? {} : { effort: patch.effort }),
      ...(nextDueAt === undefined ? {} : { nextDueAt }),
      updatedAt: w.now,
    })
    .where(eq(schema.researchTopics.id, id))
    .returning()
    .get();
  emitTopic(w, id);
  return row;
}

/** What a draft still lacks before it can be saved, by field. */
export function topicMissing(row: ResearchTopicRow): string[] {
  const has: Record<(typeof TOPIC_SAVE_NEEDS)[number], boolean> = {
    objective: row.objective.trim() !== '',
    projects: 'all' in row.projects || row.projects.ids.length > 0,
    rhythm: row.rhythm !== null,
  };
  return TOPIC_SAVE_NEEDS.filter((field) => !has[field]);
}

/** Makes a draft an active topic that next runs at `nextDueAt`; a draft missing a field is refused by name. */
export function saveResearchTopic(
  w: WriteContext,
  id: ResearchTopicId,
  nextDueAt: string,
): ResearchTopicRow {
  const row = requireResearchTopic(w.tx, id);
  const missing = topicMissing(row);
  if (missing.length > 0)
    throw new InvalidError(`A topic needs its ${missing.join(', ')} before it can be saved.`);
  const saved = w.tx
    .update(schema.researchTopics)
    .set({
      state: TopicState.Active,
      name: row.name.trim() === '' ? nameFromObjective(row.objective) : row.name,
      nextDueAt,
      updatedAt: w.now,
    })
    .where(eq(schema.researchTopics.id, id))
    .returning()
    .get();
  emitTopic(w, id);
  return saved;
}

function nameFromObjective(objective: string): string {
  const flat = objective.replace(/\s+/g, ' ').trim();
  return flat.length <= 60 ? flat : `${flat.slice(0, 57).trimEnd()}...`;
}

/** Pauses an active topic, or resumes a paused one to next run at `nextDueAt`. */
export function setResearchTopicPaused(
  w: WriteContext,
  id: ResearchTopicId,
  paused: boolean,
  nextDueAt: string | null,
): ResearchTopicRow {
  const row = requireResearchTopic(w.tx, id);
  if (row.state === TopicState.Draft) throw new InvalidError('Save the draft before pausing it.');
  const updated = w.tx
    .update(schema.researchTopics)
    .set({
      state: paused ? TopicState.Paused : TopicState.Active,
      nextDueAt: paused ? null : nextDueAt,
      updatedAt: w.now,
    })
    .where(eq(schema.researchTopics.id, id))
    .returning()
    .get();
  emitTopic(w, id);
  return updated;
}

/** Moves an active topic's next due time on, after a scheduled run started. */
export function advanceResearchTopic(
  w: WriteContext,
  id: ResearchTopicId,
  nextDueAt: string,
): void {
  w.tx
    .update(schema.researchTopics)
    .set({ nextDueAt, updatedAt: w.now })
    .where(
      and(eq(schema.researchTopics.id, id), eq(schema.researchTopics.state, TopicState.Active)),
    )
    .run();
  emitTopic(w, id);
}

/**
 * Records an on-release check: when it ran, why the feed could not be read (null when it could) and, when
 * given, the version now seen. A topic whose
 * state has changed since the check began is left alone.
 */
export function recordReleaseCheck(
  w: WriteContext,
  id: ResearchTopicId,
  check: { readonly seen?: string; readonly from?: string; readonly error?: string },
): void {
  w.tx
    .update(schema.researchTopics)
    .set({
      releaseCheckedAt: w.now,
      // A check that reads the feed clears the last failure.
      releaseError: check.error ?? null,
      ...(check.seen === undefined ? {} : { releaseSeen: check.seen }),
      ...(check.from === undefined ? {} : { releaseFrom: check.from }),
      updatedAt: w.now,
    })
    .where(
      and(eq(schema.researchTopics.id, id), eq(schema.researchTopics.state, TopicState.Active)),
    )
    .run();
  emitTopic(w, id);
}

/** Removes a topic; the runs it made stay and keep no topic. */
export function deleteResearchTopic(w: WriteContext, id: ResearchTopicId): ResearchTopicRow {
  const row = requireResearchTopic(w.tx, id);
  w.tx
    .update(schema.researchRuns)
    .set({ topicId: null, updatedAt: w.now })
    .where(eq(schema.researchRuns.topicId, id))
    .run();
  w.tx.delete(schema.researchTopics).where(eq(schema.researchTopics.id, id)).run();
  emitTopic(w, id);
  return row;
}

/** Active topics whose next run time has come, soonest first. */
export function listDueResearchTopics(db: DbReader, now: string): ResearchTopicRow[] {
  return db
    .select()
    .from(schema.researchTopics)
    .where(
      and(
        eq(schema.researchTopics.state, TopicState.Active),
        isNotNull(schema.researchTopics.nextDueAt),
        lte(schema.researchTopics.nextDueAt, now),
      ),
    )
    .orderBy(asc(schema.researchTopics.nextDueAt))
    .all();
}

/** The earliest next run time among active topics, or null when none is waiting. */
export function nextResearchTopicDue(db: DbReader): string | null {
  const row = db
    .select({ at: schema.researchTopics.nextDueAt })
    .from(schema.researchTopics)
    .where(
      and(
        eq(schema.researchTopics.state, TopicState.Active),
        isNotNull(schema.researchTopics.nextDueAt),
      ),
    )
    .orderBy(asc(schema.researchTopics.nextDueAt))
    .limit(1)
    .get();
  return row?.at ?? null;
}

/** The draft a chat fills, or null when it fills none (or the draft is saved). */
export function draftOfChat(db: DbReader, chatId: ChatId): ResearchTopicId | null {
  return (
    db
      .select({ id: schema.researchTopics.id })
      .from(schema.researchTopics)
      .where(
        and(
          eq(schema.researchTopics.chatId, chatId),
          eq(schema.researchTopics.state, TopicState.Draft),
        ),
      )
      .limit(1)
      .get()?.id ?? null
  );
}

/** Whether a chat is the conversation that fills a draft: the one chat New Topic's tools are served to. */
export function isTopicDraftChat(db: DbReader, chatId: ChatId): boolean {
  return (
    db
      .select({ id: schema.researchTopics.id })
      .from(schema.researchTopics)
      .where(
        and(
          eq(schema.researchTopics.chatId, chatId),
          eq(schema.researchTopics.state, TopicState.Draft),
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/** Whether a run the topic made is still queued or running. */
export function topicHasUnsettledRun(db: DbReader, id: ResearchTopicId): boolean {
  return (
    db
      .select({ id: schema.researchRuns.id })
      .from(schema.researchRuns)
      .where(
        and(
          eq(schema.researchRuns.topicId, id),
          inArray(schema.researchRuns.state, [ResearchRunState.Queued, ResearchRunState.Running]),
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/** What a topic's next run is told about its earlier ones: the delta's inputs. */
export interface TopicHistory {
  /** The claims of the last filed report. */
  readonly claims: StoredClaim[];
  /** Findings from earlier reports that are still open Watch findings. */
  readonly watching: ResearchFindingDto[];
  /** Findings the builder decided not to do. */
  readonly notDoing: ResearchFindingDto[];
}

export function topicHistory(db: DbReader, id: ResearchTopicId): TopicHistory {
  const runs = runsOfTopics(db, [id]);
  const last = runs.find((r) => r.state === ResearchRunState.Filed);
  const findings = findingsOfRuns(db, runs);
  return {
    claims: last?.claims ?? [],
    watching: findings
      .filter(
        (f) =>
          f.verdict === FindingVerdict.Watch &&
          (f.state === FindingState.Open || f.state === FindingState.Watching),
      )
      .map(toResearchFindingDto),
    notDoing: findings.filter((f) => f.state === FindingState.NotDoing).map(toResearchFindingDto),
  };
}

export interface RadarSearchRow {
  readonly runId: ResearchRunRow['id'];
  readonly findingId: ResearchFindingRow['id'] | null;
  readonly kind: 'input' | 'brief' | 'finding';
  readonly text: string;
}

/** The longest a search needle is, and the most hits it returns. */
const SEARCH_NEEDLE_MAX = 200;
const SEARCH_LIMIT = 30;

function likePattern(needle: string): string {
  return `%${needle.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Radar's panel search: run inputs, report briefs and finding titles that contain the text. */
export function searchRadar(db: DbReader, query: string): RadarSearchRow[] {
  const needle = query.trim().slice(0, SEARCH_NEEDLE_MAX);
  if (needle === '') return [];
  const pattern = likePattern(needle);
  const hit = (column: SQLiteColumn): SQL => sql`${column} LIKE ${pattern} ESCAPE '\\'`;
  const runs = db
    .select()
    .from(schema.researchRuns)
    .where(or(hit(schema.researchRuns.input), hit(schema.researchRuns.brief)))
    .orderBy(desc(schema.researchRuns.startedAt))
    .limit(SEARCH_LIMIT)
    .all();
  const findings = db
    .select()
    .from(schema.researchFindings)
    .where(hit(schema.researchFindings.title))
    .orderBy(desc(schema.researchFindings.createdAt))
    .limit(SEARCH_LIMIT)
    .all();
  const lower = needle.toLowerCase();
  const rows: RadarSearchRow[] = [];
  for (const run of runs) {
    if (run.input.toLowerCase().includes(lower))
      rows.push({ runId: run.id, findingId: null, kind: 'input', text: run.input.slice(0, 200) });
    if (run.brief?.toLowerCase().includes(lower))
      rows.push({ runId: run.id, findingId: null, kind: 'brief', text: run.brief.slice(0, 200) });
  }
  for (const finding of findings)
    rows.push({
      runId: finding.runId,
      findingId: finding.id,
      kind: 'finding',
      text: finding.title,
    });
  return rows.slice(0, SEARCH_LIMIT);
}
