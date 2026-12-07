import {
  InboxItemId,
  InboxState,
  ProposalId,
  ProposalKind,
  TaskId,
  TaskStatus,
  Title,
  type InboxItemDto,
  type ProjectId,
  type SessionId,
  type TaskDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getInboxItem,
  getProposal,
  getTask,
  insertProposal,
  insertSource,
  listKinds,
  resolveProposal,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { joinedProposalIds } from './proposal-join';
import {
  declaredKinds,
  fileProposalByItself,
  prerequisiteKinds,
  taskFieldsFromProposal,
} from './proposal-task';
import { resolveCard } from './service';

/** The key of a question card's detail that holds the task one of its options files. */
export const LANE_PREREQUISITE_DETAIL = 'lanePrerequisite';

const LanePrerequisite = z.object({
  /** The option's label. */
  option: z.string().min(1),
  title: Title,
  description: z.string().min(1),
  /** The task that already is this work, when the ask named one or the lane's choice filed it. */
  existingTaskId: TaskId.nullable(),
  /** The lane's own waiting proposal card for this work, which closes once the task is filed. */
  cardId: InboxItemId.nullable(),
});
export type LanePrerequisite = z.infer<typeof LanePrerequisite>;

/** The task a question card's option files, or null for a card that names none. */
export function lanePrerequisiteOf(
  detail: Readonly<Record<string, unknown>> | null,
): LanePrerequisite | null {
  const parsed = LanePrerequisite.safeParse(detail?.[LANE_PREREQUISITE_DETAIL]);
  return parsed.success ? parsed.data : null;
}

/**
 * The task a lane's question names as its prerequisite, filed in the caller's write unless it exists: one
 * the lane's task already depends on, the open one the ask named, or a new one in the Icebox. The caller
 * makes it a dependency.
 */
export function createLanePrerequisite(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    /** The task the prerequisite is for. */
    readonly laneTaskId: TaskId;
    readonly workstreamId: WorkstreamId;
    readonly sessionId: SessionId | null;
    readonly spec: LanePrerequisite;
  },
): TaskDto {
  const { spec } = input;
  const body = spec.description;
  const { title } = taskFieldsFromProposal({ title: spec.title, body });
  const held = getTask(ctx.tx, input.laneTaskId)
    .dependsOn.map((id) => getTask(ctx.tx, id))
    .find((t) => t.id === spec.existingTaskId || t.title === title);
  if (held !== undefined) return held;
  if (spec.existingTaskId !== null) {
    const named = getTask(ctx.tx, spec.existingTaskId);
    if (named.status === TaskStatus.Open) return named;
  }
  const waiting = spec.cardId === null ? null : getInboxItem(ctx.tx, spec.cardId);
  const card = waiting?.state === InboxState.Open ? waiting : null;
  const sourceId = insertSource(ctx, 'agent', {
    workstreamId: input.workstreamId,
    ...(input.sessionId === null ? {} : { sessionId: input.sessionId }),
  });
  const proposalId = insertProposal(ctx, {
    projectId: input.projectId,
    kind: ProposalKind.NewTask,
    title: spec.title,
    body,
    sourceId,
  });
  const known = listKinds(ctx.tx);
  const kinds = prerequisiteKinds({
    title: spec.title,
    body,
    kinds: declaredKinds(card?.detail ?? null, known).map((k) => k.key),
    known,
  });
  const { task } = fileProposalByItself(ctx, proposalId, kinds, true);
  if (card !== null) closeCardAsFiled(ctx, card, task.title);
  return task;
}

/**
 * Closes a waiting proposal's card once 10db filed its work as a lane's prerequisite. Its proposal and
 * those joined to it count as accepted: a rejected one would read as work the builder turned down.
 */
export function closeCardAsFiled(ctx: WriteContext, card: InboxItemDto, title: string): void {
  const reason = `10db filed this work as the task "${title}", a prerequisite`;
  const ids = [ProposalId.parse(card.detail?.['proposalId']), ...joinedProposalIds(card.detail)];
  for (const id of ids) {
    if (getProposal(ctx.tx, id).status !== 'pending') continue;
    resolveProposal(ctx, id, { status: 'accepted', rationale: reason });
  }
  resolveCard(ctx, card.id, reason);
}

/** The card detail entry that stores `spec`. */
export function lanePrerequisiteDetail(spec: LanePrerequisite): Record<string, Json> {
  return { [LANE_PREREQUISITE_DETAIL]: { ...spec } };
}
