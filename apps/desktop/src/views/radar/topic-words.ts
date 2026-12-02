import {
  ReleaseCheck,
  ReleaseLevel,
  ReleaseSource,
  TopicEvery,
  TopicState,
  type ResearchTopicDto,
  type TopicRhythm,
} from '@10db/contracts';
import dayjs from 'dayjs';
import { fromNow } from '../../shell/relative';

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/** Weekday names in the order a Select lists them; the value is the day's number, 0 for Sunday. */
export const WEEKDAY_OPTIONS = WEEKDAYS.map((label, index) => ({ value: String(index), label }));

/** When the topic last reported, or "Never". */
export function lastReportWords(topic: Pick<ResearchTopicDto, 'lastRunAt'>, now: number): string {
  return topic.lastRunAt === null ? 'Never' : fromNow(topic.lastRunAt, now);
}

/** When it runs next: "Paused" or a draft's "Draft" stand in for a date. */
export function nextWords(topic: Pick<ResearchTopicDto, 'state' | 'nextDueAt'>): string {
  if (topic.state === TopicState.Paused) return 'Paused';
  if (topic.state === TopicState.Draft || topic.nextDueAt === null) return 'Draft';
  return dayjs(topic.nextDueAt).format('MMM D, H:mm');
}

/** Findings acted on over findings shown: "6 of 11", or a dash before any report. */
export function actedOnWords(topic: Pick<ResearchTopicDto, 'actedOn'>): string {
  const { acted, shown } = topic.actedOn;
  return shown === 0 ? '—' : `${String(acted)} of ${String(shown)}`;
}

/** A topic's name, or the placeholder a draft shows until it has one. */
export function topicName(topic: Pick<ResearchTopicDto, 'name'>): string {
  return topic.name === '' ? 'Untitled topic' : topic.name;
}

const LEVEL_WORDS = {
  [ReleaseLevel.Any]: 'any release',
  [ReleaseLevel.Minor]: 'a minor release or bigger',
  [ReleaseLevel.Major]: 'a major release',
} as const;

/** A rhythm in a sentence: "Weekly on Monday at 09:00", or what a release topic watches and how often it checks. */
export function rhythmWords(rhythm: TopicRhythm): string {
  const day = (weekday: number | undefined): string => WEEKDAYS[weekday ?? 1] ?? 'Monday';
  switch (rhythm.every) {
    case TopicEvery.Daily:
      return `Daily at ${rhythm.time}`;
    case TopicEvery.Weekly:
      return `Weekly on ${day(rhythm.weekday)} at ${rhythm.time}`;
    case TopicEvery.TwoWeeks:
      return `Every two weeks on ${day(rhythm.weekday)} at ${rhythm.time}`;
    case TopicEvery.Monthly:
      return `Monthly on day ${String(rhythm.dayOfMonth ?? 1)} at ${rhythm.time}`;
    case TopicEvery.OnRelease: {
      const source = rhythm.release.source === ReleaseSource.Github ? 'GitHub' : 'npm';
      const check =
        rhythm.check === ReleaseCheck.Weekly ? `weekly on ${day(rhythm.weekday)}` : 'daily';
      return `When ${LEVEL_WORDS[rhythm.release.level]} of ${rhythm.release.name} (${source}) ships, checked ${check} at ${rhythm.time}`;
    }
  }
}
