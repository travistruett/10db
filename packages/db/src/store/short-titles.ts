import {
  EventType,
  LONG_TITLE_OVER,
  TaskStatus,
  TaskAutoChange,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** A task whose title is too long for its card and has no short one yet. */
export interface UnnamedTask {
  readonly id: TaskId;
  readonly projectId: ProjectId;
  readonly title: string;
}

/**
 * The tasks a Board can show whose long title has no short one, or has one made from an earlier title: the
 * open ones and those finished since `finishedSince`, in live projects. Planned tasks come before parked ones, the newest first,
 * so the cards in view are named before a long Icebox.
 */
export function listUnnamedTasks(db: DbReader, finishedSince: string): UnnamedTask[] {
  return db
    .select({
      id: schema.tasks.id,
      projectId: schema.tasks.projectId,
      title: schema.tasks.title,
    })
    .from(schema.tasks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
    .where(
      and(
        isNull(schema.projects.archivedAt),
        isNull(schema.tasks.copySetupPassId),
        isNull(schema.tasks.onboardingProjectId),
        or(
          eq(schema.tasks.status, TaskStatus.Open),
          and(eq(schema.tasks.status, TaskStatus.Done), gte(schema.tasks.updatedAt, finishedSince)),
        ),
        sql`length(${schema.tasks.title}) > ${LONG_TITLE_OVER}`,
        sql`json_extract(${schema.tasks.shortTitle}, '$.of') IS NOT ${schema.tasks.title}`,
      ),
    )
    .orderBy(
      asc(sql`${schema.tasks.boardColumnId} IS NOT NULL`),
      desc(schema.tasks.createdAt),
      desc(schema.tasks.id),
    )
    .all();
}

/**
 * Gives tasks of one project their short titles, each with the title it was made from. One whose title changed
 * since is left alone, and so is one whose short title another open task of the project already has: two cards
 * must never read the same. Returns the tasks it named. The task's `updatedAt` stays: nothing about the work changed.
 */
export function setShortTitles(
  ctx: WriteContext,
  projectId: ProjectId,
  named: readonly { readonly id: TaskId; readonly title: string; readonly name: string }[],
): TaskId[] {
  if (named.length === 0) return [];
  const taken = new Set(
    ctx.tx
      .select({ title: schema.tasks.title, short: schema.tasks.shortTitle })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.projectId, projectId), eq(schema.tasks.status, TaskStatus.Open)))
      .all()
      .map(({ title, short }) => (short?.of === title ? short.name : title).toLowerCase()),
  );
  const current = new Map(
    ctx.tx
      .select({ id: schema.tasks.id, title: schema.tasks.title })
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.projectId, projectId),
          inArray(
            schema.tasks.id,
            named.map((n) => n.id),
          ),
        ),
      )
      .all()
      .map((row) => [row.id, row.title] as const),
  );
  const done: TaskId[] = [];
  for (const { id, title, name } of named) {
    if (current.get(id) !== title || taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    ctx.tx
      .update(schema.tasks)
      .set({ shortTitle: { name, of: title } })
      .where(eq(schema.tasks.id, id))
      .run();
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: id,
      data: { auto: TaskAutoChange.ShortTitle },
    });
    done.push(id);
  }
  return done;
}
