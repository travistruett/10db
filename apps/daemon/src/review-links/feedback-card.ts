import {
  CARD_RESOLUTION,
  BuilderOwns,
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
  type CardResolution,
  type InboxItemDto,
} from '@10db/contracts';
import {
  closeReviewNotes,
  getInboxItem,
  getReviewLink,
  getTask,
  insertInboxItem,
  insertTask,
  listOpenReviewNotes,
  toReviewLinkDto,
  updateInboxItem,
  type ReviewLinkRow,
  type WriteContext,
} from '@10db/db';
import { decidedByBuilder } from '../inbox';
import { toReviewNoteDto } from './note-dto';

// A link's one Feedback card (spec "4.2 Handled by the builder", the old spec's "5.7 The card"). Its title and
// body hold only counts and the reviewer's name, which the builder typed: the Inbox list is read by screens and
// by the builder bridge, so a note's words never reach it. They live on the builder-only notes route and, in a
// fence, on a Send or a Make Task.

const TITLE_MAX = 200;
const FEEDBACK_KEYS = Object.keys(FeedbackCardDetail.shape);
const BODY =
  'The page is still open in the Workbench. Send these to its agent, or make a task for later.';
const MADE_TASK_CRITERION = 'Each note is read and acted on, or ruled out.';

const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

const noteCount = (n: number): string => `${String(n)} ${n === 1 ? 'note' : 'notes'}`;

function titleOf(detail: FeedbackCardDetail): string {
  return clipText(
    `${oneLine(detail.reviewer)} left ${noteCount(detail.notes)} on ${oneLine(detail.pageLabel)}`,
    TITLE_MAX,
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

function detailOf(ctx: WriteContext, link: ReviewLinkRow, notes: number): FeedbackCardDetail {
  return FeedbackCardDetail.parse({
    linkId: link.id,
    taskId: link.taskId,
    reviewer: link.name,
    pageLabel: toReviewLinkDto(ctx.tx, link).pageLabel,
    route: link.route,
    notes,
  } satisfies FeedbackCardDetail);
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
    options: [
      { label: FeedbackChoice.MakeTask, description: 'Keep the notes as a task in the Icebox' },
      { label: FeedbackChoice.Dismiss, description: 'Close the notes without sending them' },
    ],
    recommendation: null,
    category: QuestionCategory.Other,
    urgency: Urgency.Normal,
    detail: { ...decisionDetail(decidedByBuilder(BuilderOwns.ProductAndTaste)), ...detail },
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
): void {
  const open = openCardOf(ctx, link);
  if (open === null) return;
  const notes = listOpenReviewNotes(ctx.tx, link.id).length;
  if (notes === 0) resolve(ctx, open, resolution);
  else recount(ctx, open, link, notes);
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
      resolve(ctx, card, 'Dismissed');
      return;
    case FeedbackChoice.MakeTask: {
      const page = toReviewLinkDto(ctx.tx, link).pageLabel;
      const reviewer = oneLine(link.name);
      const task = insertTask(ctx, link.projectId, {
        title: clipText(`Review notes from ${reviewer} on ${oneLine(page)}`, TITLE_MAX),
        description: [
          `Notes a reviewer left on ${oneLine(page)} (${link.route}).`,
          reviewNotesFence(link.name, open.map(toReviewNoteDto)),
        ].join('\n\n'),
        acceptanceCriteria: [MADE_TASK_CRITERION],
        areas: getTask(ctx.tx, link.taskId).areas,
      });
      closeReviewNotes(ctx, link.id, 'all');
      resolve(ctx, card, `Made task ${task.id}`);
      return;
    }
  }
}
