import {
  ReleaseCheck,
  ReleaseLevel,
  TopicEvery,
  TopicState,
  type ProjectViewDto,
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

/** `07:00` as `7:00`. */
export function timeWords(time: string): string {
  const [hour = '0', minute = '00'] = time.split(':');
  return `${String(Number(hour))}:${minute}`;
}

function ordinal(day: number): string {
  const teen = day % 100 >= 11 && day % 100 <= 13;
  const suffix = teen ? 'th' : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th');
  return `${String(day)}${suffix}`;
}

/** A rhythm in words: "Every other Monday at 7:00". Empty for a draft with none. */
export function rhythmWords(rhythm: TopicRhythm | null): string {
  if (rhythm === null) return '';
  const at = timeWords(rhythm.time);
  if (rhythm.every === TopicEvery.OnRelease) {
    const { name, level } = rhythm.release;
    const short = name.split('/').pop() ?? name;
    const kind = level === ReleaseLevel.Any ? '' : `${level} `;
    const when =
      rhythm.check === ReleaseCheck.Weekly
        ? `${WEEKDAYS[rhythm.weekday ?? 1] ?? 'Monday'}s at ${at}`
        : `Daily at ${at}`;
    return `${when} if ${short === '' ? 'it' : short} has a new ${kind}release`;
  }
  const weekday = WEEKDAYS[rhythm.weekday ?? 1] ?? 'Monday';
  switch (rhythm.every) {
    case TopicEvery.Daily:
      return `Every day at ${at}`;
    case TopicEvery.Weekly:
      return `Every ${weekday} at ${at}`;
    case TopicEvery.TwoWeeks:
      return `Every other ${weekday} at ${at}`;
    case TopicEvery.Monthly:
      return `On the ${ordinal(rhythm.dayOfMonth ?? 1)} of each month at ${at}`;
  }
}

/**
 * An on-release topic's last check: "Last seen v1.2.3, checked 10 min ago", or why the feed could not be read:
 * "Couldn't read the feed: <reason>, checked 10 min ago".
 */
export function releaseSeenWords(
  topic: Pick<ResearchTopicDto, 'releaseSeen' | 'releaseCheckedAt' | 'releaseError'>,
  now: number,
): string | null {
  if (topic.releaseCheckedAt === null) return null;
  const when = `checked ${fromNow(topic.releaseCheckedAt, now)}`;
  if (topic.releaseError !== null)
    return `Couldn't read the feed: ${topic.releaseError.replace(/\.$/, '')}, ${when}`;
  const seen = topic.releaseSeen === null ? 'Nothing seen yet' : `Last seen ${topic.releaseSeen}`;
  return `${seen}, ${when}`;
}

/** When the topic last ran, or "Never". */
export function lastWords(topic: Pick<ResearchTopicDto, 'lastRunAt'>, now: number): string {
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

/** The projects a topic reads, for a dim line: "acme-web", "2 projects" or "All projects". */
export function topicScope(
  topic: Pick<ResearchTopicDto, 'projects'>,
  projects: readonly ProjectViewDto[],
): string {
  if ('all' in topic.projects) return 'All projects';
  const [first] = topic.projects.ids;
  if (topic.projects.ids.length === 1 && first !== undefined)
    return projects.find((p) => p.id === first)?.name ?? 'A removed project';
  return `${String(topic.projects.ids.length)} projects`;
}

/** The project a one-project topic reads, or null for several or every project. */
export function topicProject(
  topic: Pick<ResearchTopicDto, 'projects'>,
  projects: readonly ProjectViewDto[],
): ProjectViewDto | null {
  if ('all' in topic.projects) return null;
  const [first] = topic.projects.ids;
  if (topic.projects.ids.length !== 1 || first === undefined) return null;
  return projects.find((p) => p.id === first) ?? null;
}

/** A topic's name, or the placeholder a draft shows until it has one. */
export function topicName(topic: Pick<ResearchTopicDto, 'name'>): string {
  return topic.name === '' ? 'Untitled topic' : topic.name;
}

/** Whether a project filter keeps the topic: it reads that project, or every project. */
export function topicsFor(
  topics: readonly ResearchTopicDto[],
  project: string | null,
): readonly ResearchTopicDto[] {
  if (project === null) return topics;
  return topics.filter(
    (topic) => 'all' in topic.projects || topic.projects.ids.some((id) => id === project),
  );
}
