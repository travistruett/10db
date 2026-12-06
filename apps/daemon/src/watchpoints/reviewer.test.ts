import { ReviewerVerdict } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { parseReviewerReply } from './reviewer';

describe('parseReviewerReply', () => {
  it('reads a verdict from prose or a fence, and treats anything else as unavailable', () => {
    expect(
      parseReviewerReply('Here you go:\n```json\n{"verdict":"clean","reason":"adds a table"}\n```'),
    ).toEqual({ verdict: ReviewerVerdict.Clean, reason: 'adds a table' });
    expect(
      parseReviewerReply(
        '{"verdict":"one_way_door","reason":"drops a column","notes":"users.name"}',
      ),
    ).toMatchObject({ verdict: ReviewerVerdict.OneWayDoor, notes: 'users.name' });
    for (const reply of [
      'looks fine to me',
      '{"verdict":"fine","reason":"ok"}',
      '{"verdict":"clean"}',
    ])
      expect(parseReviewerReply(reply).verdict).toBe(ReviewerVerdict.Unavailable);
  });
});
