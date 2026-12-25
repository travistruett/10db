import { CHAT_DEFAULT_TITLE, ProjectId, TaskId } from '@10db/contracts';
import { eq } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import * as schema from '../schema';
import type { DbReader } from './store';

/** What an id names, in the words the builder knows it by, and where it belongs. */
export interface NamedThing {
  readonly id: string;
  readonly name: string;
  readonly projectId: ProjectId | null;
  readonly taskId: TaskId | null;
}

/** Where one kind of id is kept, and its columns that say what it is. */
interface NamedTable {
  readonly table: SQLiteTable;
  readonly id: SQLiteColumn;
  readonly name: SQLiteColumn;
  /** What one that has not been named yet is called. */
  readonly unnamed?: string;
  readonly projectId?: SQLiteColumn;
  readonly taskId?: SQLiteColumn;
}

/** A kind with no name of its own, known by what it belongs to: the column that holds that thing's id. */
interface BelongsTable {
  readonly table: SQLiteTable;
  readonly id: SQLiteColumn;
  readonly of: SQLiteColumn;
}

/** By the prefix an id starts with. A kind the builder knows by no name is left out. */
const NAMED: Readonly<Record<string, NamedTable | BelongsTable>> = {
  acc: { table: schema.accounts, id: schema.accounts.id, name: schema.accounts.label },
  att: {
    table: schema.taskAttachments,
    id: schema.taskAttachments.id,
    name: schema.taskAttachments.name,
    taskId: schema.taskAttachments.taskId,
  },
  bat: {
    table: schema.batches,
    id: schema.batches.id,
    name: schema.batches.title,
    projectId: schema.batches.projectId,
  },
  bcl: {
    table: schema.boardColumns,
    id: schema.boardColumns.id,
    name: schema.boardColumns.name,
    projectId: schema.boardColumns.projectId,
  },
  cht: {
    table: schema.chats,
    id: schema.chats.id,
    name: schema.chats.title,
    unnamed: CHAT_DEFAULT_TITLE,
    projectId: schema.chats.projectId,
  },
  cvf: {
    table: schema.conversationFiles,
    id: schema.conversationFiles.id,
    name: schema.conversationFiles.name,
  },
  cnv: {
    table: schema.conversations,
    id: schema.conversations.id,
    of: schema.conversations.ownerId,
  },
  dec: {
    table: schema.decisions,
    id: schema.decisions.id,
    name: schema.decisions.question,
    projectId: schema.decisions.projectId,
  },
  gol: {
    table: schema.goals,
    id: schema.goals.id,
    name: schema.goals.title,
    projectId: schema.goals.projectId,
  },
  inb: {
    table: schema.inboxItems,
    id: schema.inboxItems.id,
    name: schema.inboxItems.title,
    projectId: schema.inboxItems.projectId,
  },
  knd: { table: schema.kinds, id: schema.kinds.id, name: schema.kinds.label },
  pas: {
    table: schema.passes,
    id: schema.passes.id,
    name: schema.passes.name,
    projectId: schema.passes.projectId,
  },
  pri: {
    table: schema.principles,
    id: schema.principles.id,
    name: schema.principles.statement,
    projectId: schema.principles.projectId,
  },
  prj: {
    table: schema.projects,
    id: schema.projects.id,
    name: schema.projects.name,
    projectId: schema.projects.id,
  },
  rfn: {
    table: schema.researchFindings,
    id: schema.researchFindings.id,
    name: schema.researchFindings.title,
    projectId: schema.researchFindings.projectId,
  },
  rl: {
    table: schema.reviewLinks,
    id: schema.reviewLinks.id,
    name: schema.reviewLinks.name,
    projectId: schema.reviewLinks.projectId,
    taskId: schema.reviewLinks.taskId,
  },
  rrn: {
    table: schema.researchRuns,
    id: schema.researchRuns.id,
    name: schema.researchRuns.input,
  },
  rtp: {
    table: schema.researchTopics,
    id: schema.researchTopics.id,
    name: schema.researchTopics.name,
  },
  shp: {
    table: schema.shapes,
    id: schema.shapes.id,
    name: schema.shapes.title,
    projectId: schema.shapes.projectId,
  },
  sop: {
    table: schema.conversationItems,
    id: schema.conversationItems.id,
    of: schema.conversationItems.conversationId,
  },
  tln: {
    table: schema.taskLinks,
    id: schema.taskLinks.id,
    name: schema.taskLinks.path,
    taskId: schema.taskLinks.taskId,
  },
  tsk: {
    table: schema.tasks,
    id: schema.tasks.id,
    name: schema.tasks.title,
    projectId: schema.tasks.projectId,
    taskId: schema.tasks.id,
  },
  ws: { table: schema.workstreams, id: schema.workstreams.id, of: schema.workstreams.taskId },
};

// The columns' types are lost through the map, so a row is read back by its shape.
const NamedRow = z.object({
  name: z.string().nullable(),
  projectId: ProjectId.nullable().default(null),
  taskId: TaskId.nullable().default(null),
});

const OwnerRow = z.object({ of: z.string() });

/**
 * What the id names now, or what it belongs to when its kind has no name; null for one that names nothing 10db
 * holds, or nothing with a name.
 */
export function namedThing(db: DbReader, id: string): NamedThing | null {
  const prefix = id.split('_')[0] ?? '';
  const at = Object.hasOwn(NAMED, prefix) ? NAMED[prefix] : undefined;
  if (at === undefined) return null;
  if ('of' in at) {
    const row = db.select({ of: at.of }).from(at.table).where(eq(at.id, id)).get();
    return row === undefined ? null : namedThing(db, OwnerRow.parse(row).of);
  }
  const { table, id: key, unnamed = null, ...columns } = at;
  const row = db.select(columns).from(table).where(eq(key, id)).get();
  if (row === undefined) return null;
  const { name, ...place } = NamedRow.parse(row);
  const called = name ?? unnamed;
  return called === null ? null : { id, name: called, ...place };
}
