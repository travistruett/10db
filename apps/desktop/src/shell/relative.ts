import { useInterval } from '@mantine/hooks';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useState } from 'react';

dayjs.extend(relativeTime);

/** How often relative times refresh; minutes are the finest unit shown. */
const RELATIVE_REFRESH_MS = 30_000;

/** The current time, refreshed on an interval, so a relative time stays true while it is on screen. */
export function useNow(intervalMs: number = RELATIVE_REFRESH_MS): number {
  const [now, setNow] = useState(() => Date.now());
  useInterval(
    () => {
      setNow(Date.now());
    },
    intervalMs,
    { autoInvoke: true },
  );
  return now;
}

/** "2 minutes ago", for timestamps (ms or ISO) shown to the builder, relative to `now`. */
export function fromNow(at: number | string, now: number = Date.now()): string {
  return dayjs(at).from(now);
}

/** How long ago, in the largest whole unit: "12m", "3h", "2d". */
export function elapsedWords(since: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
  if (minutes >= 24 * 60) return `${String(Math.floor(minutes / (24 * 60)))}d`;
  if (minutes >= 60) return `${String(Math.floor(minutes / 60))}h`;
  return `${String(minutes)}m`;
}

/** A time of day, with the date only when it is not today: `22:29`, or `Nov 24 09:05`. */
export function clockTime(at: number | string, now: number = Date.now()): string {
  const when = dayjs(at);
  return when.isSame(now, 'day') ? when.format('HH:mm') : when.format('MMM D HH:mm');
}

/** Whether something ahead is less than a day away, so its time of day alone names it. */
export function withinADay(at: number | string, now: number = Date.now()): boolean {
  return dayjs(at).diff(now, 'hour', true) < 24;
}

/** When something ahead happens, in the few letters a card has room for: a time within a day, else the date. */
export function comingTime(at: number | string, now: number = Date.now()): string {
  return dayjs(at).format(withinADay(at, now) ? 'HH:mm' : 'MMM D');
}

/** The day something happened, to end a sentence with: `today`, `yesterday`, or `on Nov 24`. */
export function dayWords(at: number | string, now: number = Date.now()): string {
  const when = dayjs(at);
  if (when.isSame(now, 'day')) return 'today';
  return when.isSame(dayjs(now).subtract(1, 'day'), 'day')
    ? 'yesterday'
    : `on ${when.format('MMM D')}`;
}

/** The exact local time, for a tooltip beside a relative one. */
export function absoluteTime(at: number | string): string {
  return dayjs(at).format('YYYY-MM-DD HH:mm:ss');
}
