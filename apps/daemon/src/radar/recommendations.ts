import {
  projectHarness,
  TopicEvery,
  TopicState,
  type ProjectId,
  type TopicRecommendationsDto,
  type TopicRelease,
} from '@10db/contracts';
import { getAccount, getProject, listResearchTopics, type DbReader } from '@10db/db';
import { readManifests, recommend } from './recommend';

/**
 * What New Topic recommends watching for one project: its tracked manifests' known frameworks and its account's
 * agent, minus what a saved topic already watches. Computed on request; reading the manifests is the cost.
 */
export async function recommendationsFor(
  db: DbReader,
  projectId: ProjectId,
): Promise<TopicRecommendationsDto> {
  const project = getProject(db, projectId);
  const watched = listResearchTopics(db).flatMap(
    (topic): Pick<TopicRelease, 'source' | 'name'>[] =>
      topic.state !== TopicState.Draft && topic.rhythm?.every === TopicEvery.OnRelease
        ? [topic.rhythm.release]
        : [],
  );
  return {
    recommendations: recommend({
      project: project.name,
      manifests: await readManifests(project.repoPath),
      agent: projectHarness(project, getAccount(db, project.accountId)),
      watched,
    }),
  };
}
