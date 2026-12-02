import { CardTier, postNotice } from '../inbox';
import {
  AcceptanceChoice,
  AcceptanceDetail,
  AcceptanceVerdict,
  BuilderOwns,
  builderOwnsOf,
  CardDecider,
  CriterionStanding,
  DeferredProof,
  decisionDetail,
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

/**
 * What a product call offers: the builder's own words for the three answers. The Inbox card shows these as
 * stored, so the e2e seeds them from here and checks the card the daemon writes.
 */
export const PRODUCT_CALL_OPTIONS: readonly InboxOption[] = [
  {
    label: AcceptanceChoice.Accept,
    description: 'It is right as it is: the work stays',
  },
  {
    label: AcceptanceChoice.Drop,
    description: 'This is not needed: the task stops asking for it',
    undo: 'no',
  },
  {
    label: AcceptanceChoice.SendBack,
    description: 'It needs a change: files a follow-up task with your note',
    needsNote: true,
  },
];

/** What the card offers: with the findings already filed as a task, Needs Work would file a second one. */
const optionsFor = (followUp: FindingsFollowUp | null): InboxOption[] =>
  OPTIONS.filter((o) => followUp === null || o.label !== AcceptanceChoice.SendBack);

/**
 * Says on the run's open acceptance card that its review findings are now a follow-up task, and drops the
 * Needs Work answer, which would file a second one. Does nothing when the run has no open acceptance card, and
 * leaves a product call as it is: its question and answers are the builder's, and Change It stays on offer.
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
  if (builderOwnsOf(live) === BuilderOwns.ProductAndTaste) return;
  // The card's closing line is the one that offers the answers; what was found above it stays as it is.
  const lines = live.body.split('\n');
  lines[lines.length - 1] = followUpLine(followUp);
  updateInboxItem(ctx, live.id, { body: lines.join('\n'), options: optionsFor(followUp) });
}

/**
 * Notes, on the task and in Activity, each criterion the run could not prove that no lane can prove before the
 * merge (`deferredProof`): one the pull request's checks settle, one that needs later runs or a later
 * measurement, and one nobody can judge better at a desk (by pattern or by the read's standing). It asks the
 * builder nothing. A later pass of the same criterion replaces its notice (same key).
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
    if (r.verdict === AcceptanceVerdict.Met) continue;
    const pattern = deferredProof(r.criterion);
    const kind =
      pattern ?? (r.standing === CriterionStanding.Unprovable ? DeferredProof.Unprovable : null);
    if (kind === null) continue;
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId: input.projectId,
      taskId: input.taskId,
      key: `deferred-criterion:${input.taskId}:${r.criterion}`,
      tone: 'info',
      ...deferredNotice(kind, input.taskTitle, r.criterion, day),
    });
  }
}

function deferredNotice(
  kind: DeferredProof,
  taskTitle: string,
  criterion: string,
  day: string,
): { line: string; body: string } {
  switch (kind) {
    case DeferredProof.Later:
      return {
        line: `Check later (noted ${day}): ${criterion}`,
        body: `"${taskTitle}" has a criterion that only later runs or a later measurement can show, so no lane could prove it before the merge. It is noted here on ${day} as a reminder to look, and asks nothing of you now.`,
      };
    case DeferredProof.PullRequestChecks:
      return {
        line: `Left to its pull request's checks: ${criterion}`,
        body: `"${taskTitle}" has a criterion about its pull request's checks, which only exist once the pull request is open. 10db reads them there; it asks nothing of you.`,
      };
    case DeferredProof.Unprovable:
      return {
        line: `Recorded as unproven: ${criterion}`,
        body: `"${taskTitle}" has a check no lane can prove and you couldn't judge better at your desk: it is about flakes, load or many runs. 10db records it as unproven and asks nothing.`,
      };
    default:
      return kind satisfies never;
  }
}

/** What the product-call card opens with: which calls are the builder's, and that the work still lands. */
function productCallBrief(taskTitle: string, calls: number): CardBrief {
  return {
    happened: clipText(
      `10db can't tell whether ${calls === 1 ? 'one check' : `${String(calls)} checks`} for "${taskTitle}" ${calls === 1 ? 'is' : 'are'} met without a call of yours.`,
      200,
    ),
    yours: 'It is a product or taste call: only you can say what you want here.',
    did: ['Let the work go on: nothing waits on this card.'],
    ifLeft: 'Stays here. The change lands as it is, and the check stays open.',
  };
}

/**
 * Asks the builder the product calls the acceptance check found, as the calls they are: a criterion 10db can't
 * settle without their say on what they want. The run never waits on it. A workstream has one live card, so a
 * second pass updates it. Returns null when there are no calls.
 */
export function raiseProductCallCard(
  ctx: WriteContext,
  input: {
    readonly workstreamId: WorkstreamId;
    readonly projectId: ProjectId;
    readonly taskTitle: string;
    readonly calls: readonly AcceptanceCriterionResult[];
  },
): InboxItemDto | null {
  if (input.calls.length === 0) return null;
  const live = openItemsForWorkstream(ctx.tx, input.workstreamId).find(
    (item) => item.kind === InboxKind.Acceptance && item.state === InboxState.Open,
  );
  const body = [
    "10db can't tell whether this is done without a call of yours:",
    ...input.calls.map((c) => `- ${c.criterion}: ${foundNote(c.note)}`),
    '',
    'Say it is right as it is, that it is not needed, or what to change.',
  ].join('\n');
  const title = `Your call: ${input.taskTitle}`;
  const options = [...PRODUCT_CALL_OPTIONS];
  // The stored detail lists only the calls, so Accept and Drop reach nothing else.
  const detail = withBrief(
    {
      criteria: [...input.calls],
      unasked: null,
      sentBack: false,
      reviewFollows: false,
      tryIt: false,
      ...decisionDetail({ decider: CardDecider.Builder, owns: BuilderOwns.ProductAndTaste }),
    },
    productCallBrief(input.taskTitle, input.calls.length),
    options,
  );
  if (live) return updateInboxItem(ctx, live.id, { title, body, options, detail });
  return insertInboxItem(ctx, {
    projectId: input.projectId,
    kind: InboxKind.Acceptance,
    title,
    body,
    options,
    // Never Accept: a rule that recommended accepting would answer the builder's call for them.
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
