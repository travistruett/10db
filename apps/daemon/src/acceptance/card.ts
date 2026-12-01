import { coverageSection } from '../evals';
import { CardTier, postNotice } from '../inbox';
import { proofNeedsHands } from './hands';
import { unaskedDescription, unprovenResults } from './read';
import {
  AcceptanceChoice,
  AcceptanceDetail,
  AcceptanceVerdict,
  DeferredProof,
  deferredProof,
  clipText,
  foundNote,
  isBuildersAnswer,
  InboxKind,
  InboxState,
  withBrief,
  type CardBrief,
  type InboxAnswer,
  type InboxItemDto,
  type AcceptanceCriterionResult,
  type InboxOption,
  type ProjectId,
  type TaskId,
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

/** The follow-up task that already holds this run's review findings, when one was filed. */
export interface FindingsFollowUp {
  readonly title: string;
}

/** The card's last line: what the builder can say, given whether the review findings are already a task. */
function followUpLine(followUp: FindingsFollowUp | null): string {
  return followUp === null
    ? 'Say it looks done, say it is not needed, or send the work back with a note.'
    : `The review findings are already filed as the task "${followUp.title}", which will send the work back. Say it looks done, or say it is not needed.`;
}

function bodyOf(
  detail: AcceptanceDetail,
  reviewFollows: boolean,
  evalLines: readonly string[],
  followUp: FindingsFollowUp | null,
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
    `${where}. 10db sent the work back for fixes as often as it could, and this is what it found ${open.length === 1 ? 'for the criterion' : 'for each criterion'} it could not prove:`,
    ...open.map((c) => `- ${c.criterion}: ${foundNote(c.note)}`),
    ...extra,
    '',
    followUpLine(followUp),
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
    undo: 'no',
  },
  {
    label: AcceptanceChoice.SendBack,
    description: 'It needs work: files a follow-up task with your note',
    needsNote: true,
  },
];

/** What the card opens with: how much 10db could not prove, why that is the builder's call, and what a leftover does. */
function acceptanceBrief(input: {
  readonly taskTitle: string;
  readonly unproven: number;
  readonly total: number;
  readonly reviewFollows: boolean;
}): CardBrief {
  const where = input.reviewFollows ? 'The work went on to review' : 'The work shipped';
  return {
    happened: clipText(
      `10db could not prove ${String(input.unproven)} of ${String(input.total)} criteria for "${input.taskTitle}".`,
      200,
    ),
    yours:
      'Only you can say whether work with unproven criteria is good enough, or whether a criterion is still wanted.',
    did: ['Sent the work back for fixes as often as its limits allow.', `${where}.`],
    ifLeft: 'Stays here. Nothing waits on it, and the unproven criteria stay unproven.',
  };
}

/** What the card offers: with the findings already filed as a task, Needs Work would file a second one. */
const optionsFor = (followUp: FindingsFollowUp | null): InboxOption[] =>
  OPTIONS.filter((o) => followUp === null || o.label !== AcceptanceChoice.SendBack);

/** The follow-up filed for the run's review findings, read from the steps that shipped at the limit. */
function findingsFollowUpOf(
  ctx: WriteContext,
  workstreamId: WorkstreamId,
): FindingsFollowUp | null {
  const filed = getWorkstreamRow(ctx.tx, workstreamId).steps.find((s) => s.shippedAtLimit);
  return filed?.shippedAtLimit ? { title: filed.shippedAtLimit.followUpTitle } : null;
}

/**
 * Says on the run's open acceptance card that its review findings are now a follow-up task, and drops the
 * Needs Work answer, which would file a second one. Does nothing when the run has no open acceptance card.
 */
export function noteFindingsFollowUp(
  ctx: WriteContext,
  workstreamId: WorkstreamId,
  followUp: FindingsFollowUp,
): void {
  const live = openItemsForWorkstream(ctx.tx, workstreamId).find(
    (item) => item.kind === InboxKind.Acceptance && item.state === InboxState.Open,
  );
  if (!live) return;
  // The card's closing line is the one that offers the answers; what was found above it stays as it is.
  const lines = live.body.split('\n');
  lines[lines.length - 1] = followUpLine(followUp);
  updateInboxItem(ctx, live.id, { body: lines.join('\n'), options: optionsFor(followUp) });
}

/**
 * Notes, on the task and in Activity, each criterion the run could not prove that no lane can prove before the
 * merge (`deferredProof`): one the pull request's checks settle, or one that needs later runs or a later
 * measurement. It asks the builder nothing. A later pass of the same criterion replaces its notice (same key).
 */
export function noteDeferredCriteria(
  ctx: WriteContext,
  input: {
    projectId: ProjectId;
    taskId: TaskId;
    taskTitle: string;
    results: readonly AcceptanceCriterionResult[];
  },
): void {
  const day = ctx.now.slice(0, 10);
  for (const r of input.results) {
    const kind = deferredProof(r.criterion);
    if (kind === null || r.verdict === AcceptanceVerdict.Met) continue;
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId: input.projectId,
      taskId: input.taskId,
      key: `deferred-criterion:${input.taskId}:${r.criterion}`,
      tone: 'info',
      line:
        kind === DeferredProof.Later
          ? `Check later (noted ${day}): ${r.criterion}`
          : `Left to its pull request's checks: ${r.criterion}`,
      body:
        kind === DeferredProof.Later
          ? `"${input.taskTitle}" has a criterion that only later runs or a later measurement can show, so no lane could prove it before the merge. It is noted here on ${day} as a reminder to look, and asks nothing of you now.`
          : `"${input.taskTitle}" has a criterion about its pull request's checks, which only exist once the pull request is open. 10db reads them there; it asks nothing of you.`,
    });
  }
}

/**
 * Tells the builder which criteria the acceptance check could not settle on a run that went on. A workstream has
 * one live acceptance card: a second pass updates it. The run never waits on it. Criteria only the builder can
 * check are left off this card: they are asked once the change is in the builder's hands (`raiseTryItCards`), so
 * this returns null when they are all there is to ask. So are criteria no lane can prove before the merge
 * (`noteDeferredCriteria`). A run with no commits raises none: it built nothing, so there is nothing to confirm;
 * the failed run's card says so.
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
    /** How many commits the run made. */
    commits: number;
  },
): InboxItemDto | null {
  if (input.commits === 0) return null;
  const later = new Set(criteriaOnlyBuilderCanCheck(input.detail, input.reviewFollows));
  const left = new Set(
    input.detail.criteria.map((c) => c.criterion).filter((c) => deferredProof(c) !== null),
  );
  const asked: AcceptanceDetail = {
    ...input.detail,
    criteria: input.detail.criteria.filter(
      (c) => !later.has(c.criterion) && !left.has(c.criterion),
    ),
  };
  if (
    later.size + left.size > 0 &&
    unprovenResults(asked.criteria, input.reviewFollows).length === 0
  )
    return null;
  const live = openItemsForWorkstream(ctx.tx, input.workstreamId).find(
    (item) => item.kind === InboxKind.Acceptance && item.state === InboxState.Open,
  );
  const followUp = findingsFollowUpOf(ctx, input.workstreamId);
  const body = bodyOf(asked, input.reviewFollows, input.evalLines, followUp);
  const title = `10db couldn't confirm this is done: ${input.taskTitle}`;
  // The stored detail lists only what the card asks, so Looks Done never accepts a criterion it left off.
  const options = optionsFor(followUp);
  const detail = withBrief(
    { ...asked, reviewFollows: input.reviewFollows },
    acceptanceBrief({
      taskTitle: input.taskTitle,
      unproven: unprovenResults(asked.criteria, input.reviewFollows).length,
      total: asked.criteria.length,
      reviewFollows: input.reviewFollows,
    }),
    options,
  );
  if (live) return updateInboxItem(ctx, live.id, { title, body, options, detail });
  return insertInboxItem(ctx, {
    projectId: input.projectId,
    kind: InboxKind.Acceptance,
    title,
    body,
    options,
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
 * listed as open. Only the builder's answer counts (`isBuildersAnswer`): their own, or an agent's they delegated the
 * card to. Any other answer an agent or a rule gave accepts nothing.
 */
export function acceptedCriteria(db: DbReader, workstreamId: WorkstreamId): Set<string> {
  const accepted = new Set<string>();
  for (const card of answeredItemsForWorkstream(db, workstreamId, InboxKind.Acceptance)) {
    if (card.answer?.choice !== AcceptanceChoice.Accept) continue;
    if (!isBuildersAnswer(card.answer)) continue;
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
