import {
  ROLE_LABEL,
  REVIEW_CARD_DETAIL,
  ReviewCardDetail,
  type InboxItemDto,
} from '@10db/contracts';
import { ShowAllFold } from '../../shell/show-all-fold';
import { CardSection } from '../inbox/card-section';
import { FindingsList } from './review-findings';

/** The review that failed a workstream, read from its card; null for any other card. */
export function reviewRejection(item: InboxItemDto): ReviewCardDetail | null {
  const parsed = ReviewCardDetail.safeParse(item.detail?.[REVIEW_CARD_DETAIL]);
  return parsed.success ? parsed.data : null;
}

/** About ten lines of findings before the rest fold behind Show All. */
const FINDINGS_FOLD_PX = 220;

/** What the last review found, on the card of the workstream it failed; nothing for a review that listed none. */
export function ReviewRejection({ review }: { readonly review: ReviewCardDetail }) {
  if (review.findings.length === 0 && review.structured.length === 0) return null;
  return (
    <CardSection label={`What ${review.personaName || ROLE_LABEL[review.role]} found`}>
      <ShowAllFold maxHeight={FINDINGS_FOLD_PX}>
        <FindingsList findings={review.findings} structured={review.structured} />
      </ShowAllFold>
    </CardSection>
  );
}
