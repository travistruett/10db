import { coverageSection } from '../evals';
import { proofNeedsHands } from './hands';
import { unaskedDescription, unprovenResults } from './read';
import {
  AcceptanceChoice,
  AcceptanceDetail,
  AcceptanceVerdict,
  Answerer,
  InboxKind,
  InboxState,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  answeredItemsForWorkstream,
  dropTaskCriteria,
  getWorkstreamRow,
  insertAcceptanceFollowUp,
  insertInboxItem,
  openItemsForWorkstream,
  updateInboxItem,
  type DbReader,
  type WriteContext,
} from '@10db/db';

/**
 * The unproven criteria only the builder can check (a device, the host, a sign-in). Such a criterion is never
 * asked while the work is still on its way: it waits until the builder can try the change (`try-it.ts`).
 */
export function criteriaOnlyBuilderCanCheck(
  detail: AcceptanceDetail,
  reviewFollows: boolean,
): string[] {
  return unprovenResults(detail.criteria, reviewFollows)
    .filter((c) => proofNeedsHands(c.criterion) !== null)
    .map((c) => c.criterion);
}

function bodyOf(
  detail: AcceptanceDetail,
  reviewFollows: boolean,
  evalLines: readonly string[],
): string {
  const unasked = unaskedDescription(detail.unasked);
  const where = reviewFollows ? 'The work went on to review' : 'The work shipped';
  const open = detail.criteria.filter((c) => c.verdict !== AcceptanceVerdict.Met);
  const extra = [
    ...(unasked === null
      ? []
      : ['', `It may also do something the task didn't ask for: ${unasked}`]),
    ...coverageSection(evalLines),
  ];
  return [
    `${where}. 10db asked for fixes as often as it could and still couldn't confirm ${open.length === 1 ? 'this is' : 'these are'} done:`,
    ...open.map((c) => `- ${c.criterion} (${c.note})`),
    ...extra,
    '',
    'Say it looks done, say it is not needed, or send the work back with a note.',
  ].join('\n');
}

const OPTIONS: readonly InboxOption[] = [
  {
    label: AcceptanceChoice.Accept,
    description: 'It looks done to me: the work stays as it is',
  },
  {
    label: AcceptanceChoice.Drop,
    description: 'This is not needed: the task stops asking for it',
  },
  {
    label: AcceptanceChoice.SendBack,
    description: 'It needs work: files a follow-up task with your note',
  },
];

/**
 * Tells the builder which criteria the acceptance check could not settle on a run that went on. A workstream has
 * one live acceptance card: a second pass updates it. The run never waits on it. Criteria only the builder can
 * check are left off this card: they are asked once the change is in the builder's hands (`raiseTryItCards`), so
 * this returns null when they are all there is to ask.
 */
export function raiseAcceptanceCard(
  ctx: WriteContext,
  input: {
    workstreamId: WorkstreamId;
    projectId: ProjectId;
    taskTitle: string;
    detail: AcceptanceDetail;
    reviewFollows: boolean;
    /** What the eval suites the change touched have to say; the card is never raised for them alone. */
    evalLines: readonly string[];
  },
): InboxItemDto | null {
  const later = new Set(criteriaOnlyBuilderCanCheck(input.detail, input.reviewFollows));
  const asked: AcceptanceDetail = {
    ...input.detail,
    criteria: input.detail.criteria.filter((c) => !later.has(c.criterion)),
  };
  if (later.size > 0 && unprovenResults(asked.criteria, input.reviewFollows).length === 0)
    return null;
  const live = openItemsForWorkstream(ctx.tx, input.workstreamId).find(
    (item) => item.kind === InboxKind.Acceptance && item.state === InboxState.Open,
  );
  const body = bodyOf(asked, input.reviewFollows, input.evalLines);
  const title = `10db couldn't confirm this is done: ${input.taskTitle}`;
  // The stored detail lists only what the card asks, so Looks Done never accepts a criterion it left off.
  const detail = { ...asked, reviewFollows: input.reviewFollows };
  if (live) return updateInboxItem(ctx, live.id, { title, body, options: OPTIONS, detail });
  return insertInboxItem(ctx, {
    projectId: input.projectId,
    kind: InboxKind.Acceptance,
    title,
    body,
    options: [...OPTIONS],
    // Never Accept: a rule that recommended accepting unproven work would lower the builder's bar.
    recommendation: null,
    category: 'product',
    urgency: 'normal',
    detail,
    foldKey: null,
    targets: [{ workstreamId: input.workstreamId, sessionId: null }],
  });
}

/**
 * The criteria the builder accepted without proof, as they stood: those an answered acceptance card of the workstream
 * listed as open. Only the builder's own answer counts; an answer an agent or a rule gave accepts nothing. One stored
 * before answers named who gave them has no answerer and counts, since the builder was the only one who could answer then.
 */
export function acceptedCriteria(db: DbReader, workstreamId: WorkstreamId): Set<string> {
  const accepted = new Set<string>();
  for (const card of answeredItemsForWorkstream(db, workstreamId, InboxKind.Acceptance)) {
    if (card.answer?.choice !== AcceptanceChoice.Accept) continue;
    if (card.answer.answerer !== undefined && card.answer.answerer !== Answerer.Builder) continue;
    const detail = AcceptanceDetail.safeParse(card.detail);
    if (!detail.success) continue;
    for (const c of detail.data.criteria)
      if (c.verdict !== AcceptanceVerdict.Met) accepted.add(c.criterion);
  }
  return accepted;
}

/**
 * Acts on the answer to an acceptance card inside the write that closes it. Accept changes nothing here:
 * `acceptedCriteria` reads the answered card from then on. Drop takes the criteria the card listed off the task.
 * Send back files one Ready follow-up task for them, with the builder's note, and leaves the original run as it is.
 */
export function applyAcceptanceAnswer(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: Pick<InboxAnswer, 'choice' | 'note'>,
): void {
  if (answer.choice !== AcceptanceChoice.SendBack && answer.choice !== AcceptanceChoice.Drop)
    return;
  const target = item.targets[0];
  if (!target) return;
  const detail = AcceptanceDetail.safeParse(item.detail);
  const criteria = detail.success
    ? detail.data.criteria
        .filter((c) => c.verdict !== AcceptanceVerdict.Met)
        .map((c) => c.criterion)
    : [];
  const taskId = getWorkstreamRow(ctx.tx, target.workstreamId).taskId;
  if (answer.choice === AcceptanceChoice.Drop) dropTaskCriteria(ctx, taskId, criteria);
  else insertAcceptanceFollowUp(ctx, taskId, { criteria, note: (answer.note ?? '').trim() });
}
