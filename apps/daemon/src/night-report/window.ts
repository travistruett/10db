import { InvalidError, type NightReportQuery } from '@10db/contracts';

export interface ReportWindow {
  readonly since: Date;
  readonly until: Date;
}

/** The hours a night ends and starts, local time. */
export const NIGHT_ENDS_HOUR = 8;
export const NIGHT_STARTS_HOUR = 19;
const DAY_MS = 86_400_000;
/** The longest window a report replays minute by minute; the 21-day baseline fits well inside. */
const MAX_WINDOW_DAYS = 92;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parse(text: string, field: string, endOfDay: boolean): Date {
  if (DATE_ONLY.test(text)) {
    const [y, m, d] = text.split('-').map(Number);
    const day = new Date(y ?? 0, (m ?? 1) - 1, (d ?? 1) + (endOfDay ? 1 : 0));
    if (Number.isNaN(day.getTime())) throw new InvalidError(`${field} is not a date: ${text}`);
    return day;
  }
  const at = new Date(text);
  if (Number.isNaN(at.getTime()))
    throw new InvalidError(`${field} is not a date or a timestamp: ${text}`);
  return at;
}

/** The most recent local 08:00 at or before `now`. */
export function lastNightEnd(now: Date): Date {
  const end = new Date(now);
  end.setHours(NIGHT_ENDS_HOUR, 0, 0, 0);
  if (end > now) end.setDate(end.getDate() - 1);
  return end;
}

/** 19:00 local the evening before `at`'s day, whatever a clock change did to the hours between. */
function eveningBefore(at: Date): Date {
  const evening = new Date(at);
  evening.setDate(evening.getDate() - 1);
  evening.setHours(NIGHT_STARTS_HOUR, 0, 0, 0);
  return evening;
}

/** The whole night that ends at `end`, a local 08:00: 19:00 the evening before to `end`. */
export function nightEndingAt(end: Date): ReportWindow {
  return { since: eveningBefore(end), until: end };
}

/**
 * How early a timer set for 08:00 may fire and still save the night ending then; a timer can fire a few
 * milliseconds early.
 */
const SCHEDULE_SLACK_MS = 60_000;

/** The night the 08:00 job saves: the one ending at the 08:00 just passed, or about to pass. */
export function scheduledNightEnd(now: Date): Date {
  return lastNightEnd(new Date(now.getTime() + SCHEDULE_SLACK_MS));
}

/**
 * The window a request names. A date is local midnight for `since` and the end of that day for `until` (the day is
 * included, up to now); neither given, the last night: 19:00 to 08:00 local, or, asked before 08:00, the night still
 * running, from 19:00 to now; only `until`, the day before it.
 */
export function resolveWindow(query: NightReportQuery, now: Date): ReportWindow {
  if (query.since === undefined && query.until === undefined) {
    if (now.getHours() < NIGHT_ENDS_HOUR) return { since: eveningBefore(now), until: now };
    return nightEndingAt(lastNightEnd(now));
  }
  const until =
    query.until !== undefined
      ? new Date(Math.min(parse(query.until, 'until', true).getTime(), now.getTime()))
      : now;
  const since =
    query.since !== undefined
      ? parse(query.since, 'since', false)
      : new Date(until.getTime() - DAY_MS);
  if (since >= until) throw new InvalidError('since must be before until');
  if (until.getTime() - since.getTime() > MAX_WINDOW_DAYS * DAY_MS)
    throw new InvalidError(`a report covers at most ${String(MAX_WINDOW_DAYS)} days`);
  return { since, until };
}
