import {
  clipText,
  QuestionCategory,
  Urgency,
  type InboxItemDto,
  type InboxOption,
  type ProjectId,
  type SessionId,
  type TaskDto,
  type WorkstreamId,
} from '@10db/contracts';
import type { WriteContext } from '@10db/db';
import { recordAssumption } from '../assumptions';
import { lanePrerequisiteDetail, taskFieldsFromProposal, type InboxService } from '../inbox';
import { ChainStopWhy, type ChainStop } from './prerequisite-chain';

/** The answers of the card a stopped prerequisite raises; 10db adds "Park the task". */
export const ChainChoice = {
  ThereNow: "It's There Now",
  FileIt: 'File It as a Task',
  DoWithout: 'Do Without It',
} as const;

const OPTIONS: readonly InboxOption[] = [
  { label: ChainChoice.ThereNow, description: 'It exists now: the run goes on and looks again' },
  {
    label: ChainChoice.FileIt,
    description: '10db files it as a task, and this one waits for it',
  },
  { label: ChainChoice.DoWithout, description: 'The run goes on without it' },
];

/** The fold key of a lane task's card, so its lane asking again joins the one card. */
const FOLD_PREFIX = 'prerequisite-chain';

const TITLE_ROOM = 200;

/** What the lane is told once its prerequisite went to the builder. */
export const CHAIN_STOP_NOTE =
  "10db asked the builder for this on one card and filed no task, so there is nothing to wait on. Don't propose or ask for it again: finish what doesn't depend on it, commit, and end your turn. The run holds on that card until the builder answers.";

/** Why a lane's assumed prerequisite was asked rather than filed, on its card and in its answer. */
export const CHAIN_STOP_REASON =
  "10db filed nothing for this: the task is in a chain of prerequisites that isn't making progress, so the builder's choice decides whether it is filed.";

function whyLine(stop: ChainStop): string {
  const lane = stop.chain[0];
  const laneTitle = lane === undefined ? 'this task' : `"${lane.title}"`;
  switch (stop.why) {
    case ChainStopWhy.NeedsBuilder:
      return 'The lane says only the builder can make this (a plan, a spec or a product decision), so 10db filed no task.';
    case ChainStopWhy.Nested:
      return `${laneTitle} is itself a prerequisite 10db filed, so 10db asks before filing a prerequisite of a prerequisite.`;
    case ChainStopWhy.Repeated:
      return `It asks again for ${stop.shared === null ? 'what' : `"${stop.shared}", which`} a task in this chain already needs and nobody has made, so 10db asks instead of filing another task for it.`;
    default: {
      const never: never = stop.why;
      return never;
    }
  }
}

/**
 * Raises the one question a stopped prerequisite puts to the builder, in the caller's write, with nothing
 * assumed, so the run holds on it at its turn end. Its "File It as a Task" option files the prerequisite
 * the lane asked for; the same lane task asking again joins the open card.
 */
export function raiseChainQuestion(
  ctx: WriteContext,
  inbox: InboxService,
  input: {
    readonly projectId: ProjectId;
    readonly workstreamId: WorkstreamId;
    readonly sessionId: SessionId;
    readonly laneTask: TaskDto;
    readonly ask: { readonly title: string; readonly body: string };
    readonly stop: ChainStop;
  },
): { readonly item: InboxItemDto; readonly afterCommit: () => void } {
  const { laneTask, ask, stop } = input;
  const fields = taskFieldsFromProposal(ask);
  const chain = stop.chain.map((t) => `- ${t.title} (${t.id})`);
  const question = clipText(`Build "${ask.title}" first?`, TITLE_ROOM);
  const assumption = (inboxId: InboxItemDto['id']) => ({
    projectId: input.projectId,
    taskId: laneTask.id,
    workstreamId: input.workstreamId,
    category: QuestionCategory.Product,
    topic: null,
    question,
    options: OPTIONS.map((o) => o.label),
    assumed: null,
    undo: null,
    inboxId,
  });
  const raised = inbox.raiseQuestion(ctx, {
    projectId: input.projectId,
    workstreamId: input.workstreamId,
    sessionId: input.sessionId,
    kind: 'question',
    title: question,
    body: [
      `"${laneTask.title}" waits on it.`,
      '',
      ask.body,
      '',
      whyLine(stop),
      '',
      'The chain, nearest first:',
      ...chain,
    ].join('\n'),
    options: OPTIONS,
    recommendation: null,
    category: QuestionCategory.Product,
    urgency: Urgency.Normal,
    signal: new AbortController().signal,
    foldKey: `${FOLD_PREFIX}:${laneTask.id}`,
    detail: lanePrerequisiteDetail({
      option: ChainChoice.FileIt,
      title: fields.title,
      description: fields.description === '' ? fields.title : fields.description,
      existingTaskId: null,
      cardId: null,
    }),
    onCreated: (inner, created) => {
      recordAssumption(inner, assumption(created.id));
    },
  });
  // A card folded into the lane task's open one already has its row: this returns it.
  recordAssumption(ctx, assumption(raised.item.id));
  return raised;
}
