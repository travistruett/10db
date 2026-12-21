import {
  CARD_RESOLUTION,
  BuilderOwns,
  DEFAULT_BOARD_COLUMN,
  TASK_MESSAGE_MAX_CHARS,
  ConflictError,
  FeedbackCardDetail,
  FeedbackChoice,
  InboxKind,
  InboxState,
  QuestionCategory,
  Urgency,
  clipText,
  decisionDetail,
  reviewNotesFence,
  withBrief,
  type CardBrief,
  type CardResolution,
  type InboxOption,
  type InboxItemDto,
  type InboxItemId,
} from '@10db/contracts';
import {
  closeReviewNotes,
  getInboxItem,
  getProject,
  getReviewLink,
  getTask,
  iceboxColumnId,
  insertBoardColumn,
  insertInboxItem,
  insertTask,
  moveTask,
  listOpenReviewNotes,
  toReviewLinkDto,
  updateInboxItem,
  type ReviewLinkRow,
  type ReviewNoteRow,
  type WriteContext,
} from '@10db/db';
import { decidedByBuilder, fitTitle } from '../inbox';
import { toReviewNoteDto } from './note-dto';

// A link's one Feedback card (spec "4.2 Handled by the builder", the old spec's "5.7 The card"). Its title and
// body hold only counts and the reviewer's name, which the builder typed: the Inbox list is read by screens and
// by the builder bridge, so a note's words never reach it. They live on the builder-only notes route and, in a
// fence, on a Send or a Make Task.

/** A task's title from this card stays within the task's own limit. */
const TITLE_MAX = 200;
const FEEDBACK_KEYS = Object.keys(FeedbackCardDetail.shape);
const BODY =
  'The page is still open in the Workbench. Send these to its agent, or make a task for later.';
const MADE_TASK_CRITERION = 'Each note is read and acted on, or ruled out.';

const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

const noteCount = (n: number): string => `${String(n)} ${n === 1 ? 'note' : 'notes'}`;

function titleOf(detail: RaisedDetail): string {
  return fitTitle(
    `${clipText(oneLine(detail.reviewer), 20)} left ${noteCount(detail.notes)} on ${clipText(oneLine(detail.pageLabel), 24)}`,
  );
}

/** The card's own fields; its detail also carries the declared decision, which this schema doesn't hold. */
function readDetail(card: InboxItemDto): FeedbackCardDetail {
  const own = Object.fromEntries(
    Object.entries(card.detail ?? {}).filter(([key]) => FEEDBACK_KEYS.includes(key)),
  );
  return FeedbackCardDetail.parse(own);
}

/** The link's open Feedback card, if the builder has one waiting. */
function openCardOf(ctx: WriteContext, link: ReviewLinkRow): InboxItemDto | null {
  const id = toReviewLinkDto(ctx.tx, link).feedbackCardId;
  return id === null ? null : getInboxItem(ctx.tx, id);
}

/** What a card holds when raised or recounted: everything but the task Make Task files later. */
type RaisedDetail = Omit<FeedbackCardDetail, 'taskFiled'>;

function detailOf(ctx: WriteContext, link: ReviewLinkRow, notes: number): RaisedDetail {
  return FeedbackCardDetail.omit({ taskFiled: true }).parse({
    linkId: link.id,
    taskId: link.taskId,
    reviewer: link.name,
    pageLabel: toReviewLinkDto(ctx.tx, link).pageLabel,
    route: link.route,
    notes,
  } satisfies RaisedDetail);
}

/** The open card with its title and count rewritten, no `inbox.opened`. */
function recount(
  ctx: WriteContext,
  card: InboxItemDto,
  link: ReviewLinkRow,
  notes: number,
): InboxItemDto {
  const detail = detailOf(ctx, link, notes);
  if (readDetail(card).notes === notes && card.title === titleOf(detail)) return card;
  return updateInboxItem(ctx, card.id, {
    title: titleOf(detail),
    detail: { ...card.detail, ...detail },
  });
}

/** What the card opens with: the reviewer's words never come into it. */
const BRIEF: CardBrief = {
  happened: 'The page is still open in the Workbench, so the notes can go straight to its agent.',
  yours: 'Only you can say whether the notes are worth acting on now, or later.',
  did: ['Kept the notes where only you can read them.'],
  ifLeft: 'The notes stay here, and the link keeps them for 30 days after it ends.',
};

const OPTIONS: readonly InboxOption[] = [
  {
    label: FeedbackChoice.MakeTask,
    description: 'Makes a task in the Icebox from the notes, and closes them.',
  },
  { label: FeedbackChoice.Dismiss, description: 'Closes the notes without sending them.' },
];

/** In the write that stored a note: opens the link's Feedback card, or recounts the open one. */
export function raiseFeedbackCard(ctx: WriteContext, link: ReviewLinkRow): InboxItemDto {
  const notes = listOpenReviewNotes(ctx.tx, link.id).length;
  const open = openCardOf(ctx, link);
  if (open !== null) return recount(ctx, open, link, notes);
  const detail = detailOf(ctx, link, notes);
  return insertInboxItem(ctx, {
    projectId: link.projectId,
    kind: InboxKind.Feedback,
    title: titleOf(detail),
    body: BODY,
    options: [...OPTIONS],
    recommendation: null,
    category: QuestionCategory.Other,
    urgency: Urgency.Normal,
    detail: withBrief(
      {
        ...decisionDetail(decidedByBuilder(BuilderOwns.ProductAndTaste)),
        ...detail,
        // The row's source line names the task the page belongs to.
        taskIds: [link.taskId],
      },
      BRIEF,
      OPTIONS,
    ),
    foldKey: null,
    // A target needs a workstream, and nothing runs for this card: no lane, task or page waits on it.
    targets: [],
  });
}

function resolve(ctx: WriteContext, card: InboxItemDto, reason: string): void {
  const resolution: CardResolution = { by: '10db', reason };
  updateInboxItem(ctx, card.id, {
    state: InboxState.Resolved,
    detail: { ...card.detail, [CARD_RESOLUTION]: resolution },
  });
}

/**
 * Closes the card when the link has no open note left, writing `resolution` to `detail[CARD_RESOLUTION]` as
 * `InboxService` does for a card it closes; recounts it otherwise.
 */
export function settleFeedbackCard(
  ctx: WriteContext,
  link: ReviewLinkRow,
  resolution: string,
): InboxItemId | null {
  const open = openCardOf(ctx, link);
  if (open === null) return null;
  const notes = listOpenReviewNotes(ctx.tx, link.id).length;
  if (notes > 0) {
    recount(ctx, open, link, notes);
    return null;
  }
  resolve(ctx, open, resolution);
  return open.id;
}

/** Recount each affected card in the write that keeps or removes its page message. */
export function feedbackForMessage(
  ctx: WriteContext,
  link: ReviewLinkRow,
  action: 'send' | 'restore',
  closed?: InboxItemId,
): InboxItemId | null {
  if (action === 'send') return settleFeedbackCard(ctx, link, "Sent to the page's agent");
  if (closed !== undefined) {
    const previous = getInboxItem(ctx.tx, closed);
    if (openCardOf(ctx, link) === null) {
      // This send closed the last note. Reopen its card without emitting a new notification.
      const { [CARD_RESOLUTION]: _resolution, ...detail } = previous.detail ?? {};
      const updated = detailOf(ctx, link, listOpenReviewNotes(ctx.tx, link.id).length);
      updateInboxItem(ctx, closed, {
        state: InboxState.Open,
        detail: { ...detail, ...updated },
        title: titleOf(updated),
      });
      return null;
    }
    // A later arrival already has its own open card. Keep one and correct the history of this send.
    resolve(ctx, previous, 'Sending failed. The notes returned to Feedback.');
  }
  raiseFeedbackCard(ctx, link);
  return null;
}

/** `InboxService.answer`'s hook for a Feedback card: Make Task or Dismiss, in the answer's write. */
export function applyFeedbackAnswer(
  ctx: WriteContext,
  card: InboxItemDto,
  choice: FeedbackChoice,
): void {
  const detail = readDetail(card);
  const link = getReviewLink(ctx.tx, detail.linkId);
  const open = link === null ? [] : listOpenReviewNotes(ctx.tx, detail.linkId);
  if (link === null || open.length === 0)
    throw new ConflictError('This card has no note left to act on');
  switch (choice) {
    case FeedbackChoice.Dismiss:
      closeReviewNotes(ctx, link.id, 'all');
      return;
    case FeedbackChoice.MakeTask: {
      const page = oneLine(toReviewLinkDto(ctx.tx, link).pageLabel);
      const reviewer = oneLine(link.name);
      const project = getProject(ctx.tx, link.projectId);
      const known = new Set(project.areas.map((area) => area.name));
      const pageAreas = getTask(ctx.tx, link.taskId).areas.filter((area) => known.has(area));
      const made = insertTask(ctx, link.projectId, {
        title: clipText(`Review notes from ${reviewer} on ${page}`, TITLE_MAX),
        description: describeNotes(page, link, open),
        acceptanceCriteria: [MADE_TASK_CRITERION],
        areas:
          pageAreas.length > 0 ? pageAreas : project.areas.slice(0, 1).map((area) => area.name),
      });
      // Parked in the Icebox, which the project may not have yet, so no picker offers it as a run.
      const column = iceboxColumnId(ctx.tx, link.projectId);
      moveTask(ctx, made.id, {
        to: column ?? insertBoardColumn(ctx, link.projectId, { name: DEFAULT_BOARD_COLUMN }).id,
        after: null,
        before: null,
      });
      updateInboxItem(ctx, card.id, { detail: { ...card.detail, taskFiled: made.id } });
      closeReviewNotes(ctx, link.id, 'all');
      return;
    }
  }
}

/**
 * The task's description: a line naming the page and route, then the notes in their fence. Past the length a
 * task message may have, the newest notes that fit stay and one line says how many older notes stay with the link.
 */
function describeNotes(page: string, link: ReviewLinkRow, open: readonly ReviewNoteRow[]): string {
  const build = (kept: number): string => {
    const left = open.length - kept;
    return [
      `Notes a reviewer left on ${page} (${link.route}).`,
      reviewNotesFence(
        link.name,
        open.slice(left).map((note) => toReviewNoteDto(note, link.route)),
      ),
      ...(left > 0
        ? [
            `${String(left)} older ${left === 1 ? 'note' : 'notes'} didn't fit here; the link keeps them for 30 days after it ends.`,
          ]
        : []),
    ].join('\n\n');
  };
  let kept = open.length;
  while (kept > 1 && build(kept).length > TASK_MESSAGE_MAX_CHARS) kept -= 1;
  return build(kept);
}
