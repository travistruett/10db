import { describe, expect, it } from 'vitest';
import { matchEarlierFollowUps } from './follow-up-match';

const followUp = (title: string, description = '') => ({ title, description });

describe('which follow-ups a rerun repeats', () => {
  const earlier = [
    followUp(
      "A rerun that rewords a follow-up's title under a reused complete_step opId does not file a duplicate task",
      'complete_step matches follow-ups by exact title, so a reworded title files a second Icebox task.',
    ),
    followUp(
      'The review card names the findings it was raised for',
      'The card body is empty when the reviewer wrote notes with no numbering.',
    ),
  ];

  it('matches a reworded title and a reordered pair to the earlier follow-ups, each once', () => {
    const rerun = [
      followUp(
        'The review card lists the findings it was raised for',
        'An empty card body when notes are not numbered.',
      ),
      followUp(
        'A reworded follow-up title under a reused opId files a second task',
        'A rerun writes its follow-ups afresh, so exact title matching misses a reworded one.',
      ),
    ];
    expect(matchEarlierFollowUps(rerun, earlier)).toEqual([1, 0]);
  });

  it('matches equal titles first and lets a new finding and a repeated title through', () => {
    const rerun = [
      followUp('Something about the sandbox profile never seen before', 'Seatbelt allows a write.'),
      followUp(earlier[1]?.title ?? '', 'Differently worded.'),
      followUp(earlier[1]?.title ?? '', 'The same title a second time.'),
    ];
    expect(matchEarlierFollowUps(rerun, earlier)).toEqual([-1, 1, -1]);
  });
});
