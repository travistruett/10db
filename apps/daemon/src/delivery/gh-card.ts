import type { InboxAnswer, InboxItemDto } from '@10db/contracts';
import {
  GH_CHECK_CHOICE,
  GH_CHECK_DETAIL,
  REFUSED_JOBS_CHOICE,
  REFUSED_JOBS_DETAIL,
} from './cards';
import type { PrWatch } from './pr-watch';

/**
 * Acts on the answers of the two cards about GitHub itself before the inbox records them. Check again
 * on the gh card: the watch reads every followed pull request now instead of at its next interval
 * (`PrWatch.recheck`). The card closes with the answer; if gh still fails, that round raises a fresh
 * one, so the builder hears how gh fails now. Try Now on the refused-jobs card: the watch asks for
 * the owner's refused runs again (`PrWatch.tryRefusedNow`). Any other answer changes nothing.
 */
export function createGhCardAnswers(
  watch: Pick<PrWatch, 'recheck' | 'tryRefusedNow'>,
): (item: InboxItemDto, answer: InboxAnswer) => void {
  return (item, answer) => {
    const owner = item.detail?.[REFUSED_JOBS_DETAIL];
    if (typeof owner === 'string' && answer.choice === REFUSED_JOBS_CHOICE) {
      watch.tryRefusedNow(owner);
      return;
    }
    if (item.detail?.[GH_CHECK_DETAIL] !== true || answer.choice !== GH_CHECK_CHOICE) return;
    watch.recheck();
  };
}
