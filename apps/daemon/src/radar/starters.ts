import {
  ReleaseCheck,
  ReleaseLevel,
  ReleaseSource,
  TopicEvery,
  TopicSourceKind,
  TopicStarterId,
  TOPIC_STARTER_NAMES,
  type TopicBriefFields,
  type TopicRelease,
} from '@10db/contracts';

// The starter topics New Topic offers: briefs that work on any project, filled into a draft that the builder
// then confirms, edits and saves. Generic on purpose, so none names a 10db file.

type Starter = Pick<TopicBriefFields, 'name' | 'objective' | 'measures' | 'sources' | 'rhythm'>;

const MONDAY = 1;

const lead = (url: string) => ({ url, kind: TopicSourceKind.Lead });

function releases(name: string, repository: string, product: string): Starter {
  return {
    name,
    objective: `What each ${product} release changes for how this project uses ${product}: its instructions files, settings, hooks, skills, MCP servers and plugins. Flag what breaks and what we could adopt.`,
    measures: [
      `Nothing in this project's ${product} setup breaks on a release without a warning here`,
    ],
    sources: [],
    rhythm: {
      every: TopicEvery.OnRelease,
      release: { source: ReleaseSource.Github, name: repository, level: ReleaseLevel.Any },
      check: ReleaseCheck.Weekly,
      weekday: MONDAY,
      time: '09:00',
    },
  };
}

/** A recommended release watch, worded for a dependency the project uses. */
export function recommendedWatch(
  recommendation: { readonly release: TopicRelease; readonly displayName: string },
  project: string,
): Starter {
  const { displayName } = recommendation;
  return {
    name: `${displayName} releases`,
    objective: `What each ${displayName} release changes for ${project}: deprecations, breaking changes, and new features its code could use.`,
    measures: [`${project} never falls behind a ${displayName} release without a warning here`],
    sources: [],
    rhythm: {
      every: TopicEvery.OnRelease,
      release: { ...recommendation.release, level: ReleaseLevel.Minor },
      check: ReleaseCheck.Weekly,
      weekday: MONDAY,
      time: '09:00',
    },
  };
}

export const STARTERS: Readonly<Record<TopicStarterId, Starter>> = {
  [TopicStarterId.ClaudeCodeReleases]: releases(
    TOPIC_STARTER_NAMES[TopicStarterId.ClaudeCodeReleases],
    'anthropics/claude-code',
    'Claude Code',
  ),
  [TopicStarterId.CodexReleases]: releases(
    TOPIC_STARTER_NAMES[TopicStarterId.CodexReleases],
    'openai/codex',
    'Codex',
  ),
  [TopicStarterId.AgenticPractices]: {
    name: TOPIC_STARTER_NAMES[TopicStarterId.AgenticPractices],
    objective:
      'New practices for building software with coding agents (Claude Code, Codex and the like): workflows, prompting, review, testing, tooling. Report what this project’s setup could adopt, and what it does that has fallen out of favour.',
    measures: ['Each report names one practice worth trying, or says nothing changed'],
    sources: [
      lead('https://www.anthropic.com/engineering'),
      lead('https://www.anthropic.com/news'),
      lead('https://openai.com/news/'),
      lead('https://simonwillison.net/'),
    ],
    rhythm: { every: TopicEvery.Weekly, weekday: 3, time: '09:00' },
  },
  [TopicStarterId.DependencyWatch]: {
    name: TOPIC_STARTER_NAMES[TopicStarterId.DependencyWatch],
    objective:
      'Security advisories, deprecations and new major versions for the dependencies in this project’s manifests.',
    measures: ['No dependency in use has an open advisory that this project has not seen'],
    sources: [],
    rhythm: { every: TopicEvery.Weekly, weekday: MONDAY, time: '09:00' },
  },
  [TopicStarterId.StackPractices]: {
    name: TOPIC_STARTER_NAMES[TopicStarterId.StackPractices],
    objective:
      'New recommended practices, deprecations and patterns for the main frameworks and tools in this project’s manifests, from their official docs and blogs. Report what this project does differently and whether to change it.',
    measures: ['Each report says what this project does differently from the current guidance'],
    sources: [],
    rhythm: { every: TopicEvery.Monthly, dayOfMonth: 1, time: '09:00' },
  },
  [TopicStarterId.ModelNews]: {
    name: TOPIC_STARTER_NAMES[TopicStarterId.ModelNews],
    objective:
      'New models, retirements and price changes from the providers this project’s accounts use.',
    measures: ['No model this project uses is retired or repriced without a warning here'],
    sources: [],
    rhythm: { every: TopicEvery.Weekly, weekday: 5, time: '09:00' },
  },
};
