import { and, desc, eq, ne, or, sql } from 'drizzle-orm';
import {
  InboxState,
  ProposalKind,
  TaskStatus,
  type ExternalKind,
  type GoalId,
  type InboxItemId,
  type ProjectId,
  type ProposalId,
  type TaskId,
} from '@10db/contracts';
import * as schema from '../schema';
import type { DbReader } from './store';
import { listTaskWindowPlaces } from './tasks';

/** How many of a project's open tasks a new proposal is compared with, newest first. */
export const OPEN_TASK_CANDIDATES = 200;
/** How many waiting new-task proposals a new proposal is compared with, newest first. */
export const WAITING_PROPOSAL_CANDIDATES = 50;

export interface OpenTaskCandidate {
  readonly id: TaskId;
  readonly title: string;
  readonly description: string;
}

export interface WaitingProposalCandidate {
  readonly id: ProposalId;
  readonly title: string;
  readonly body: string;
  /** The open card the builder answers for it. */
  readonly cardId: InboxItemId;
}

/** The project's open tasks, newest first and bounded, that a lane's new-task proposal could repeat. */
export function openTaskCandidates(db: DbReader, projectId: ProjectId): OpenTaskCandidate[] {
  return db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      description: schema.tasks.description,
    })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), eq(schema.tasks.status, TaskStatus.Open)))
    .orderBy(desc(schema.tasks.createdAt), desc(schema.tasks.id))
    .limit(OPEN_TASK_CANDIDATES)
    .all();
}

/** Where a lane's task sits: the goal it belongs to and the tracker issue it came from, either of which may be none. */
export interface TaskScope {
  readonly goalId: GoalId | null;
  readonly externalKind: ExternalKind | null;
  readonly externalId: string | null;
}

/**
 * The project's tasks of the same goal or tracker issue as the proposing lane's task, other than that task,
 * whose work has landed (done on the Board: a merged pull request or a finished local delivery), newest
 * first and bounded. A task that is done but still shipping, blocked or closed without merging is not one.
 */
export function doneTaskCandidates(
  db: DbReader,
  projectId: ProjectId,
  own: TaskId,
  scope: TaskScope,
): OpenTaskCandidate[] {
  const sameScope = [
    scope.goalId === null ? undefined : eq(schema.tasks.goalId, scope.goalId),
    scope.externalKind === null || scope.externalId === null
      ? undefined
      : and(
          eq(schema.tasks.externalKind, scope.externalKind),
          eq(schema.tasks.externalId, scope.externalId),
        ),
  ].filter((c) => c !== undefined);
  if (sameScope.length === 0) return [];
  const landed = new Set(
    listTaskWindowPlaces(db, projectId)
      .filter((place) => place.settled)
      .map((place) => place.id),
  );
  return db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      description: schema.tasks.description,
    })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.status, TaskStatus.Done),
        ne(schema.tasks.id, own),
        or(...sameScope),
      ),
    )
    .orderBy(desc(schema.tasks.createdAt), desc(schema.tasks.id))
    .limit(OPEN_TASK_CANDIDATES)
    .all()
    .filter((task) => landed.has(task.id));
}

/**
 * The project's pending new-task proposals that wait on an open card of their own, newest first and
 * bounded. A proposal joined to another's card has no card of its own, so it is not one.
 */
export function waitingProposalCandidates(
  db: DbReader,
  projectId: ProjectId,
): WaitingProposalCandidate[] {
  return db
    .select({
      id: schema.proposals.id,
      title: schema.proposals.title,
      body: schema.proposals.body,
      cardId: schema.inboxItems.id,
    })
    .from(schema.proposals)
    .innerJoin(
      schema.inboxItems,
      and(
        eq(schema.inboxItems.kind, 'proposal'),
        eq(schema.inboxItems.state, InboxState.Open),
        sql`json_extract(${schema.inboxItems.detail}, '$.proposalId') = ${schema.proposals.id}`,
      ),
    )
    .where(
      and(
        eq(schema.proposals.projectId, projectId),
        eq(schema.proposals.status, 'pending'),
        eq(schema.proposals.kind, ProposalKind.NewTask),
      ),
    )
    .orderBy(desc(schema.proposals.createdAt), desc(schema.proposals.id))
    .limit(WAITING_PROPOSAL_CANDIDATES)
    .all();
}
