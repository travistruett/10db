import { TopicStarterId, type ProjectId } from '@10db/contracts';
import {
  IconBook,
  IconCpu,
  IconPackage,
  IconSparkles,
  IconTag,
  type Icon,
} from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';

/** The templates in the order New Topic lists them. */
export const STARTERS = [
  TopicStarterId.ClaudeCodeReleases,
  TopicStarterId.CodexReleases,
  TopicStarterId.AgenticPractices,
  TopicStarterId.DependencyWatch,
  TopicStarterId.StackPractices,
  TopicStarterId.ModelNews,
] as const;

/** The GitHub repository a release template watches, so a recommendation of the same watch can stand in for it. */
export const STARTER_RELEASE_REPOSITORIES: Readonly<Partial<Record<TopicStarterId, string>>> = {
  [TopicStarterId.ClaudeCodeReleases]: 'anthropics/claude-code',
  [TopicStarterId.CodexReleases]: 'openai/codex',
};

/** How a new topic starts: blank, from a template, or with the assistant docked to draft it. */
export interface TopicStart {
  readonly starter?: TopicStarterId;
  readonly help?: true;
}

/** Opens New Topic in the project given (the rail's): blank, on a template's brief, or with Help Me Draft open. */
export function useStartTopic(project: ProjectId | null): (start?: TopicStart) => void {
  const navigate = useNavigate();
  return (start) => {
    void navigate({
      to: '/radar/topics/new',
      search: {
        ...(project === null ? {} : { project }),
        ...(start?.starter === undefined ? {} : { starter: start.starter }),
        ...(start?.help === true ? { help: 1 as const } : {}),
      },
    });
  };
}

export interface Starter {
  readonly icon: Icon;
  readonly line: string;
  /** The check the Radar box is filled with when the template is picked, for a project by name. */
  readonly question: (project: string) => string;
  readonly rhythm: string;
}

export const STARTER_CARDS: Readonly<Record<TopicStarterId, Starter>> = {
  [TopicStarterId.ClaudeCodeReleases]: {
    icon: IconTag,
    question: (project) =>
      `What has changed in Claude Code lately that matters to how ${project} uses it?`,
    line: 'What each release changes for how this project uses Claude Code.',
    rhythm: 'Mondays · when a release ships',
  },
  [TopicStarterId.CodexReleases]: {
    icon: IconTag,
    question: (project) => `What has changed in Codex lately that matters to ${project}'s setup?`,
    line: 'What each release changes for this project’s Codex setup.',
    rhythm: 'Mondays · when a release ships',
  },
  [TopicStarterId.AgenticPractices]: {
    icon: IconSparkles,
    question: (project) =>
      `What new ways of building with coding agents could ${project} adopt, and what does it do that has gone out of favour?`,
    line: 'New ways of building with coding agents, and what you do that’s gone out of favour.',
    rhythm: 'Weekly · Wednesday 9:00',
  },
  [TopicStarterId.DependencyWatch]: {
    icon: IconPackage,
    question: (project) =>
      `Are there advisories, deprecations or new majors for ${project}'s dependencies?`,
    line: 'Advisories, deprecations and majors for your manifests.',
    rhythm: 'Weekly · Monday 9:00',
  },
  [TopicStarterId.StackPractices]: {
    icon: IconBook,
    question: (project) =>
      `What new recommended practices have the frameworks ${project} uses published?`,
    line: 'New recommended practices for your frameworks, from their docs.',
    rhythm: 'Monthly · 1st, 9:00',
  },
  [TopicStarterId.ModelNews]: {
    icon: IconCpu,
    question: (project) =>
      `What new models, retirements or price changes matter to ${project}'s accounts?`,
    line: 'New models, retirements and price changes on your accounts.',
    rhythm: 'Weekly · Friday 9:00',
  },
};
