import { ReleaseCheck, ReleaseSource, TopicEvery, type TopicRhythm } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { nextDue, nextDueAfterRun } from './rhythm';

const NY = 'America/New_York';

function due(rhythm: TopicRhythm, after: string, zone = NY): string {
  return nextDue(rhythm, new Date(after), zone).toISOString();
}

// Value: protects=a topic's next run time; fails_when=a rhythm fires on the wrong day or hour, twice, or never;
// why_new=a pure rule table that Radar's schedule rests on; no_claim=the timer, catch-up or the database.
describe('nextDue', () => {
  it("names the next moment each rhythm runs, in the builder's own time zone", () => {
    const rows: [string, TopicRhythm, string, string][] = [
      // 2026-12-01 is a Tuesday. 07:00 in New York is 12:00 UTC in winter.
      [
        'daily, later today',
        { every: TopicEvery.Daily, time: '07:00' },
        '2026-12-01T10:00:00Z',
        '2026-12-01T12:00:00.000Z',
      ],
      [
        'daily, already past',
        { every: TopicEvery.Daily, time: '07:00' },
        '2026-12-01T13:00:00Z',
        '2026-12-02T12:00:00.000Z',
      ],
      [
        'daily, exactly at the time moves on',
        { every: TopicEvery.Daily, time: '07:00' },
        '2026-12-01T12:00:00Z',
        '2026-12-02T12:00:00.000Z',
      ],
      [
        'weekly Monday',
        { every: TopicEvery.Weekly, weekday: 1, time: '07:00' },
        '2026-12-01T13:00:00Z',
        '2026-12-07T12:00:00.000Z',
      ],
      [
        'monthly on the 15th',
        { every: TopicEvery.Monthly, dayOfMonth: 15, time: '09:30' },
        '2026-12-16T00:00:00Z',
        '2027-01-15T14:30:00.000Z',
      ],
      [
        "monthly on the 31st lands on February's last day",
        { every: TopicEvery.Monthly, dayOfMonth: 31, time: '09:00' },
        '2027-02-01T00:00:00Z',
        '2027-02-28T14:00:00.000Z',
      ],
      [
        'on release checks its feed daily at its time',
        {
          every: TopicEvery.OnRelease,
          release: { source: ReleaseSource.Npm, name: 'lodash', level: 'any' },
          check: ReleaseCheck.Daily,
          time: '09:00',
        },
        '2026-12-01T15:00:00Z',
        '2026-12-02T14:00:00.000Z',
      ],
      [
        'on release checked weekly waits for its weekday',
        {
          every: TopicEvery.OnRelease,
          release: { source: ReleaseSource.Npm, name: 'lodash', level: 'any' },
          check: ReleaseCheck.Weekly,
          weekday: 1,
          time: '09:00',
        },
        '2026-12-01T15:00:00Z',
        '2026-12-07T14:00:00.000Z',
      ],
      // Clocks go forward 2027-03-14 at 02:00 New York: 07:00 that morning is 11:00 UTC.
      [
        'daily across the spring change',
        { every: TopicEvery.Daily, time: '07:00' },
        '2027-03-13T13:00:00Z',
        '2027-03-14T11:00:00.000Z',
      ],
      [
        'a time the spring change skips runs just after the gap',
        { every: TopicEvery.Daily, time: '02:30' },
        '2027-03-13T12:00:00Z',
        '2027-03-14T07:30:00.000Z',
      ],
      // Clocks go back 2026-11-01: 07:00 that morning is 12:00 UTC.
      [
        'daily across the autumn change',
        { every: TopicEvery.Daily, time: '07:00' },
        '2026-10-31T12:30:00Z',
        '2026-11-01T12:00:00.000Z',
      ],
    ];
    for (const [name, rhythm, after, expected] of rows)
      expect.soft(due(rhythm, after), name).toBe(expected);
  });

  it('counts every other week from the run, however late it started', () => {
    const rhythm: TopicRhythm = { every: TopicEvery.TwoWeeks, weekday: 1, time: '07:00' };
    // Ran on its Monday at 07:00 New York.
    expect(nextDueAfterRun(rhythm, new Date('2026-12-07T12:00:05Z'), NY).toISOString()).toBe(
      '2026-12-21T12:00:00.000Z',
    );
    // A daemon that was down until Wednesday still waits for the Monday after next.
    expect(nextDueAfterRun(rhythm, new Date('2026-12-09T15:00:00Z'), NY).toISOString()).toBe(
      '2026-12-21T12:00:00.000Z',
    );
  });
});
