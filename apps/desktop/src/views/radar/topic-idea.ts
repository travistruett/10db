import type {
  ProjectId,
  ResearchProjects,
  TopicRecommendation,
  TopicStarterId,
} from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useStartTopicDraft } from '../../daemon/radar-topic-queries';
import { claimIdeaBox } from './idea-box';
import { STARTER_CARDS } from './topic-templates';

/**
 * A pick from Ideas that waits in the Radar box: a recommended release watch or a template, with the project it
 * was picked for (a template has none when the rail has none) and whether Check also saves it as a weekly topic.
 */
export type TopicIdea = (
  | { readonly kind: 'recommendation'; readonly recommendation: TopicRecommendation }
  | { readonly kind: 'template'; readonly starter: TopicStarterId }
) & {
  readonly project: ProjectId | null;
  readonly watch: boolean;
};

/** The check an idea writes into the box, for the project by name. */
export function ideaQuestion(idea: TopicIdea, project: string): string {
  if (idea.kind === 'template') return STARTER_CARDS[idea.starter].question(project);
  const { displayName, version } = idea.recommendation;
  // Worded against the pin, not its number, so a weekly topic's question stays true after the next bump.
  const pin = version === null ? '' : ` (${version} today)`;
  return `What's changed in ${displayName} since the version ${project} pins${pin}, and does any of it matter?`;
}

/** The body of the draft an idea starts, over the projects the box checks. */
export function ideaDraftBody(idea: TopicIdea, projects: ResearchProjects) {
  return idea.kind === 'template'
    ? { projects, starter: idea.starter }
    : {
        projects,
        recommendation: {
          release: idea.recommendation.release,
          displayName: idea.recommendation.displayName,
        },
      };
}

/** Customize…: the idea as a draft in New Topic's editor, filled as the picks always filled it. */
export function useCustomizeIdea(): (idea: TopicIdea) => Promise<void> {
  const navigate = useNavigate();
  const startDraft = useStartTopicDraft();
  return async (idea) => {
    if (idea.kind === 'template') {
      await navigate({
        to: '/radar/topics/new',
        search: {
          ...(idea.project === null ? {} : { project: idea.project }),
          starter: idea.starter,
        },
      });
      return;
    }
    const draft = await startDraft.mutateAsync(
      ideaDraftBody(idea, idea.project === null ? { all: true } : { ids: [idea.project] }),
    );
    claimIdeaBox(draft.id);
    await navigate({
      to: '/radar/topics/$topicId',
      params: { topicId: draft.id },
      search: { recommended: 1 },
    });
  };
}
