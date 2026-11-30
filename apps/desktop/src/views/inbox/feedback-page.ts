import {
  FeedbackCardDetail,
  InboxKind,
  PassSignOff,
  passHoldsTasks,
  type InboxItemDto,
} from '@10db/contracts';
import { useLivePass } from '../../daemon/pass-queries';

const OPEN_SENTENCE =
  'The page is still open in the Workbench. Send these to its agent, or make a task for later.';
const GONE_SENTENCE = 'The page is no longer open in the Workbench. Make a task to keep these.';

/** Why Open in Workbench is off, as its tooltip. */
export const GONE_REASON = 'The page is no longer open in the Workbench';

/** The card's own fields: its detail also holds the declared decision, which this schema doesn't. */
export function readFeedbackDetail(item: InboxItemDto): FeedbackCardDetail | null {
  const own = Object.fromEntries(
    Object.keys(FeedbackCardDetail.shape).flatMap((key) => {
      const value = item.detail?.[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
  const parsed = FeedbackCardDetail.safeParse(own);
  return parsed.success ? parsed.data : null;
}

/** Whether the card's page is open and unsigned in the live pass. */
export function useFeedbackPageOpen(
  item: InboxItemDto,
  detail: FeedbackCardDetail | null,
): boolean {
  const live = useLivePass(item.projectId).data;
  return (
    detail !== null &&
    live != null &&
    passHoldsTasks(live.pass.state) &&
    live.pages.some((page) => page.taskId === detail.taskId && page.signOff === PassSignOff.None)
  );
}

/**
 * The sentence a Feedback card says under its title, and its row says in the list: the daemon's own body
 * is fixed, so this follows whether the page is still open. Null for any other card.
 */
export function useFeedbackSentence(item: InboxItemDto): string | null {
  const detail = item.kind === InboxKind.Feedback ? readFeedbackDetail(item) : null;
  const open = useFeedbackPageOpen(item, detail);
  if (item.kind !== InboxKind.Feedback) return null;
  return open ? OPEN_SENTENCE : GONE_SENTENCE;
}
