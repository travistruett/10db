import {
  ReleaseCheck,
  ReleaseLevel,
  ReleaseSource,
  TellMe,
  TopicEvery,
  type AccountId,
  type ResearchProjects,
  type ResearchTopicDto,
  type ResearchTopicPatch,
  type TopicRhythm,
  type TopicSource,
} from '@10db/contracts';

/** Every field of a topic the builder edits by hand, as the brief and its edit form hold them. */
export interface BriefValues {
  readonly name: string;
  readonly objective: string;
  readonly projects: ResearchProjects;
  readonly measures: readonly string[];
  readonly reads: readonly string[];
  readonly exclusions: readonly string[];
  readonly sources: readonly TopicSource[];
  readonly rhythm: TopicRhythm | null;
  readonly accountId: AccountId | null;
  readonly capTokens: number | null;
  readonly tellMe: TellMe | null;
}
export type BriefField = keyof BriefValues;

export function valuesOf(topic: ResearchTopicDto): BriefValues {
  return {
    name: topic.name,
    objective: topic.objective,
    projects: topic.projects,
    measures: topic.measures,
    reads: topic.reads,
    exclusions: topic.exclusions,
    sources: topic.sources,
    rhythm: topic.rhythm,
    accountId: topic.accountId,
    capTokens: topic.capTokens,
    tellMe: topic.tellMe,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a patch must send to turn `before` into `after`: only the fields that differ. A field the daemon
 * refuses to blank (the name, the objective, the rhythm) is left out when it was emptied.
 */
export function patchBetween(before: BriefValues, after: BriefValues): ResearchTopicPatch {
  const patch: {
    -readonly [K in keyof ResearchTopicPatch]: ResearchTopicPatch[K];
  } = {};
  if (after.name !== before.name && after.name.trim() !== '') patch.name = after.name.trim();
  if (after.objective !== before.objective && after.objective.trim() !== '')
    patch.objective = after.objective.trim();
  if (!same(after.projects, before.projects)) patch.projects = after.projects;
  if (!same(after.measures, before.measures)) patch.measures = [...after.measures];
  if (!same(after.reads, before.reads)) patch.reads = [...after.reads];
  if (!same(after.exclusions, before.exclusions)) patch.exclusions = [...after.exclusions];
  if (!same(after.sources, before.sources)) patch.sources = [...after.sources];
  if (after.rhythm !== null && !same(after.rhythm, before.rhythm)) patch.rhythm = after.rhythm;
  if (after.accountId !== before.accountId) patch.accountId = after.accountId;
  if (after.capTokens !== before.capTokens) patch.capTokens = after.capTokens;
  if (after.tellMe !== before.tellMe) patch.tellMe = after.tellMe;
  return patch;
}

/**
 * The rhythm a pick of "every" starts from: mornings at 7:00, Monday, the first of the month. A release rhythm
 * starts on GitHub with no name yet, counting any release, and keeps what it watches while it is picked again.
 */
export function rhythmFor(every: TopicEvery, from: TopicRhythm | null): TopicRhythm {
  const time = from?.time ?? '07:00';
  const timed = from === null || from.every === TopicEvery.OnRelease ? null : from;
  switch (every) {
    case TopicEvery.OnRelease:
      return {
        every,
        release:
          from?.every === TopicEvery.OnRelease
            ? from.release
            : { source: ReleaseSource.Github, name: '', level: ReleaseLevel.Any },
        check: from?.every === TopicEvery.OnRelease ? from.check : ReleaseCheck.Weekly,
        weekday: from?.weekday ?? 1,
        time: from === null ? '09:00' : time,
      };
    case TopicEvery.Daily:
      return { every, time };
    case TopicEvery.Weekly:
    case TopicEvery.TwoWeeks:
      return { every, weekday: timed?.weekday ?? 1, time };
    case TopicEvery.Monthly:
      return { every, dayOfMonth: timed?.dayOfMonth ?? 1, time };
  }
}

/** How far a brief has come: objective, setup, sources and rhythm are the steps before a first run. */
export function briefProgress(values: BriefValues, hasRun: boolean): readonly boolean[] {
  return [
    values.objective.trim() !== '',
    values.measures.length > 0 || values.reads.length > 0 || values.exclusions.length > 0,
    values.sources.length > 0,
    values.rhythm !== null,
    hasRun,
  ];
}

export const TELL_ME_LABEL: Readonly<Record<TellMe, string>> = {
  [TellMe.Actionable]: 'Something to Act On',
  [TellMe.Every]: 'Every Report',
};
