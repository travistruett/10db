import { ReleaseCheck, TopicEvery, type TopicRhythm } from '@10db/contracts';

// When a topic next runs. Pure: the clock, the rhythm and a time zone in, a moment out.

const DAY_MS = 86_400_000;

interface LocalDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** The calendar day an instant falls on in a time zone. */
function localDayOf(at: Date, timeZone: string): LocalDay {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(at);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day') };
}

/** How far a time zone is ahead of UTC at an instant, in milliseconds. */
function offsetAt(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The instant a wall-clock time falls at on a day in a time zone. A time that happens twice (clocks going back)
 * is its first occurrence; one a DST jump skips lands just after the jump.
 */
function instantOf(day: LocalDay, time: string, timeZone: string): Date {
  const [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(day.year, day.month - 1, day.day, hour, minute);
  const candidates = [-DAY_MS, DAY_MS].map((shift) => {
    const offset = offsetAt(new Date(wall + shift), timeZone);
    return { at: wall - offset, offset };
  });
  const real = candidates.filter((c) => offsetAt(new Date(c.at), timeZone) === c.offset);
  const pool = real.length > 0 ? real : candidates;
  const pick = real.length > 0 ? Math.min : Math.max;
  return new Date(pick(...pool.map((c) => c.at)));
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function matches(rhythm: TopicRhythm, day: LocalDay): boolean {
  const date = new Date(Date.UTC(day.year, day.month - 1, day.day));
  switch (rhythm.every) {
    case TopicEvery.Daily:
      return true;
    case TopicEvery.OnRelease:
      return rhythm.check === ReleaseCheck.Daily || date.getUTCDay() === rhythm.weekday;
    case TopicEvery.Weekly:
    case TopicEvery.TwoWeeks:
      return date.getUTCDay() === rhythm.weekday;
    case TopicEvery.Monthly:
      return day.day === Math.min(rhythm.dayOfMonth ?? 1, daysInMonth(day.year, day.month));
  }
}

/**
 * The first moment strictly after `after` that the rhythm names, in `timeZone`. A weekly or two-weekly rhythm
 * names its weekday and a monthly one its day of the month, clamped to the month's last day. Every other week is
 * a matter of where the count starts, which `nextDueAfterRun` settles. An on-release topic is checked on its daily or weekly schedule.
 */
export function nextDue(rhythm: TopicRhythm, after: Date, timeZone: string): Date {
  const start = localDayOf(after, timeZone);
  const base = Date.UTC(start.year, start.month - 1, start.day);
  for (let offset = 0; offset <= 62; offset += 1) {
    const date = new Date(base + offset * DAY_MS);
    const day: LocalDay = {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
    if (!matches(rhythm, day)) continue;
    const at = instantOf(day, rhythm.time, timeZone);
    if (at.getTime() > after.getTime()) return at;
  }
  // Unreachable for a valid rhythm: every one names a day within two months.
  return new Date(after.getTime() + DAY_MS);
}

/**
 * The next run after one that ran at `ranAt`. An every-other-week rhythm skips the following week, so a run
 * counted from a Monday waits until the Monday after next, however late the run started.
 */
export function nextDueAfterRun(rhythm: TopicRhythm, ranAt: Date, timeZone: string): Date {
  const from =
    rhythm.every === TopicEvery.TwoWeeks ? new Date(ranAt.getTime() + 7 * DAY_MS) : ranAt;
  return nextDue(rhythm, from, timeZone);
}
