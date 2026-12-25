import { ProjectId, TaskId } from '@10db/contracts';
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
  readonly projectId?: SQLiteColumn;
  readonly taskId?: SQLiteColumn;
}

/** By the prefix an id starts with. A kind with no name of its own is left out. */
const NAMED: Readonly<Record<string, NamedTable>> = {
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
    projectId: schema.chats.projectId,
  },
  cvf: {
    table: schema.conversationFiles,
    id: schema.conversationFiles.id,
    name: schema.conversationFiles.name,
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
  tsk: {
    table: schema.tasks,
    id: schema.tasks.id,
    name: schema.tasks.title,
    projectId: schema.tasks.projectId,
    taskId: schema.tasks.id,
  },
};

// The columns' types are lost through the map, so a row is read back by its shape.
const NamedRow = z.object({
  name: z.string().nullable(),
  projectId: ProjectId.nullable().default(null),
  taskId: TaskId.nullable().default(null),
});

/** What the id names now; null for one that names nothing 10db holds, or nothing with a name. */
export function namedThing(db: DbReader, id: string): NamedThing | null {
  const prefix = id.split('_')[0] ?? '';
  const at = Object.hasOwn(NAMED, prefix) ? NAMED[prefix] : undefined;
  if (at === undefined) return null;
  const { table, id: key, ...columns } = at;
  const row = db.select(columns).from(table).where(eq(key, id)).get();
  if (row === undefined) return null;
  const { name, ...place } = NamedRow.parse(row);
  return name === null ? null : { id, name, ...place };
}
