import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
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

/** How many of a task's answered-no proposals a new proposal is compared with, newest first. */
export const ANSWERED_NO_CANDIDATES = 20;

/** The kinds of proposal that ask for work, so a no to one is a no to the others' same ask. */
const WORK_KINDS = [ProposalKind.NewTask, ProposalKind.ChangeTask] as const;

export interface AnsweredNoCandidate {
  readonly id: ProposalId;
  /** A new task was answered Not Now; a change to a task was rejected. */
  readonly kind: (typeof WORK_KINDS)[number];
  readonly title: string;
  readonly body: string;
  /** What the builder wrote with the answer; null when nothing. */
  readonly note: string | null;
}

/**
 * The new-task and change-task proposals the lanes of one task raised that the builder turned down on a card
 * of their own (Not Now, or Reject), newest first and bounded. A proposal that was merged into open work or
 * joined another's card was never put to the builder, so it is not one.
 */
export function answeredNoCandidates(
  db: DbReader,
  projectId: ProjectId,
  taskId: TaskId,
): AnsweredNoCandidate[] {
  return db
    .select({
      id: schema.proposals.id,
      kind: schema.proposals.kind,
      title: schema.proposals.title,
      body: schema.proposals.body,
      note: schema.proposals.rationale,
    })
    .from(schema.proposals)
    .innerJoin(schema.sources, eq(schema.sources.id, schema.proposals.sourceId))
    .innerJoin(
      schema.inboxItems,
      and(
        eq(schema.inboxItems.kind, 'proposal'),
        ne(schema.inboxItems.state, InboxState.Open),
        sql`json_extract(${schema.inboxItems.detail}, '$.proposalId') = ${schema.proposals.id}`,
      ),
    )
    .where(
      and(
        eq(schema.proposals.projectId, projectId),
        eq(schema.proposals.status, 'rejected'),
        inArray(schema.proposals.kind, WORK_KINDS),
        sql`json_extract(${schema.sources.ref}, '$.workstreamId') in (select ${schema.workstreams.id} from ${schema.workstreams} where ${schema.workstreams.taskId} = ${taskId})`,
      ),
    )
    .orderBy(desc(schema.proposals.createdAt), desc(schema.proposals.id))
    .limit(ANSWERED_NO_CANDIDATES)
    .all()
    .flatMap(({ kind, ...rest }) =>
      kind === ProposalKind.NewTask || kind === ProposalKind.ChangeTask ? [{ ...rest, kind }] : [],
    );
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
