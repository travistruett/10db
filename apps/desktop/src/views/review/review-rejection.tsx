import {
  ROLE_LABEL,
  REVIEW_CARD_DETAIL,
  ReviewCardDetail,
  type InboxItemDto,
} from '@10db/contracts';
import { Text } from '@mantine/core';
import { CodeSpans } from '../../shell/code-spans';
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

/** Whether the review listed what it found, so its own words are more than the card shows. */
export const listsFindings = (review: ReviewCardDetail): boolean =>
  review.findings.length > 0 || review.structured.length > 0;

/** Whether the review leaves the card anything to show for why it failed the work. */
export const saysWhy = (review: ReviewCardDetail): boolean =>
  listsFindings(review) || review.summary.trim() !== '';

/**
 * Why the last review failed the workstream, on its card: what it found, or its own words when it listed nothing.
 * Nothing for a review that left neither.
 */
export function ReviewRejection({ review }: { readonly review: ReviewCardDetail }) {
  if (!saysWhy(review)) return null;
  const who = review.personaName || ROLE_LABEL[review.role];
  const listed = listsFindings(review);
  return (
    <CardSection label={`What ${who} ${listed ? 'found' : 'said'}`}>
      <ShowAllFold maxHeight={FINDINGS_FOLD_PX}>
        {listed ? (
          <FindingsList findings={review.findings} structured={review.structured} />
        ) : (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            <CodeSpans text={review.summary.trim()} />
          </Text>
        )}
      </ShowAllFold>
    </CardSection>
  );
}
