import { InvalidError, type NightReportQuery } from '@10db/contracts';

export interface ReportWindow {
  readonly since: Date;
  readonly until: Date;
}

/** The hour the last night ends, local time; the night starts 13 hours earlier. */
export const NIGHT_ENDS_HOUR = 8;
export const NIGHT_STARTS_HOUR = 19;
const NIGHT_HOURS = 13;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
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

/**
 * The window a request names. A date is local midnight for `since` and the end of that day for `until` (the day is
 * included, up to now); neither given, the last night: 19:00 to 08:00 local; only `until`, the day before it.
 */
export function resolveWindow(query: NightReportQuery, now: Date): ReportWindow {
  const until =
    query.until !== undefined
      ? new Date(Math.min(parse(query.until, 'until', true).getTime(), now.getTime()))
      : query.since !== undefined
        ? now
        : lastNightEnd(now);
  const since =
    query.since !== undefined
      ? parse(query.since, 'since', false)
      : query.until !== undefined
        ? new Date(until.getTime() - DAY_MS)
        : new Date(until.getTime() - NIGHT_HOURS * HOUR_MS);
  if (query.since === undefined && query.until === undefined) {
    // 19:00 the evening before, whatever a clock change did to the hours between.
    const evening = new Date(until);
    evening.setDate(evening.getDate() - 1);
    evening.setHours(NIGHT_STARTS_HOUR, 0, 0, 0);
    return { since: evening, until };
  }
  if (since >= until) throw new InvalidError('since must be before until');
  if (until.getTime() - since.getTime() > MAX_WINDOW_DAYS * DAY_MS)
    throw new InvalidError(`a report covers at most ${String(MAX_WINDOW_DAYS)} days`);
  return { since, until };
}
