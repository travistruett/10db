import {
  EventType,
  InterviewDraft,
  InterviewEvidence,
  InterviewQuestion,
  InterviewState,
  mintId,
  NotFoundError,
  PartPath,
  type InterviewId,
  type ProjectId,
} from '@10db/contracts';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** An interview as it is stored. */
export interface InterviewRow {
  readonly id: InterviewId;
  readonly projectId: ProjectId;
  readonly state: InterviewState;
  readonly title: string;
  readonly reason: string;
  readonly parts: readonly PartPath[];
  readonly basis: readonly InterviewEvidence[];
  readonly questions: readonly InterviewQuestion[] | null;
  readonly drafts: readonly InterviewDraft[] | null;
  readonly saved: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type InterviewInput = Pick<InterviewRow, 'title' | 'reason' | 'parts' | 'basis'>;
export type InterviewChange = Partial<
  Pick<InterviewRow, 'state' | 'questions' | 'drafts' | 'saved'>
>;

const toRow = (row: typeof schema.interviews.$inferSelect): InterviewRow => ({
  id: row.id,
  projectId: row.projectId,
  state: row.state,
  title: row.title,
  reason: row.reason,
  // One bad row never takes the project's list with it. Questions that no longer read are none, and not unwritten:
  // writing them again would end the answers they hold.
  parts: z.array(PartPath).catch([]).parse(row.parts),
  basis: z.array(InterviewEvidence).catch([]).parse(row.basis),
  questions: z.array(InterviewQuestion).nullable().catch([]).parse(row.questions),
  drafts: z.array(InterviewDraft).nullable().catch(null).parse(row.drafts),
  saved: row.saved,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const changed = (ctx: WriteContext, id: InterviewId, projectId: ProjectId): void => {
  ctx.emit({
    type: EventType.InterviewChanged,
    entityType: 'interview',
    entityId: id,
    data: { projectId },
  });
};

export function getInterview(db: DbReader, id: InterviewId): InterviewRow {
  const row = db.select().from(schema.interviews).where(eq(schema.interviews.id, id)).get();
  if (row === undefined) throw new NotFoundError('interview', id);
  return toRow(row);
}

/** A project's interviews, newest first, the dismissed ones included. */
export function listInterviews(db: DbReader, projectId: ProjectId): InterviewRow[] {
  return db
    .select()
    .from(schema.interviews)
    .where(eq(schema.interviews.projectId, projectId))
    .orderBy(desc(schema.interviews.id))
    .all()
    .map(toRow);
}

export function insertInterview(
  ctx: WriteContext,
  projectId: ProjectId,
  state: InterviewState,
  input: InterviewInput,
): InterviewRow {
  const id = mintId('Interview');
  ctx.tx
    .insert(schema.interviews)
    .values({
      id,
      projectId,
      state,
      title: input.title,
      reason: input.reason,
      parts: [...input.parts],
      basis: [...input.basis],
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .run();
  changed(ctx, id, projectId);
  return getInterview(ctx.tx, id);
}

/** Puts a fresh set of offers in place of the ones nobody has started. */
export function replaceProposedInterviews(
  ctx: WriteContext,
  projectId: ProjectId,
  offers: readonly InterviewInput[],
): void {
  ctx.tx
    .delete(schema.interviews)
    .where(
      and(
        eq(schema.interviews.projectId, projectId),
        eq(schema.interviews.state, InterviewState.Proposed),
      ),
    )
    .run();
  // The best offer is the first, and the list reads newest first.
  for (const offer of offers.toReversed())
    insertInterview(ctx, projectId, InterviewState.Proposed, offer);
}

export function changeInterview(
  ctx: WriteContext,
  id: InterviewId,
  change: InterviewChange,
): InterviewRow {
  const { projectId } = getInterview(ctx.tx, id);
  ctx.tx
    .update(schema.interviews)
    .set({
      ...(change.state === undefined ? {} : { state: change.state }),
      ...(change.questions === undefined
        ? {}
        : { questions: change.questions === null ? null : [...change.questions] }),
      ...(change.drafts === undefined
        ? {}
        : { drafts: change.drafts === null ? null : [...change.drafts] }),
      ...(change.saved === undefined ? {} : { saved: change.saved }),
      updatedAt: ctx.now,
    })
    .where(eq(schema.interviews.id, id))
    .run();
  changed(ctx, id, projectId);
  return getInterview(ctx.tx, id);
}
