import { HumanTouchDto, type ProjectId } from '@10db/contracts';
import { useQuery } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const humanTouchKeys = {
  all: ['human-touch'],
  project: (projectId: ProjectId) => ['human-touch', projectId] as const,
} as const;

/** How often a person was needed in the project over the last 14 days; cards and runs move it. */
export function useHumanTouch(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: humanTouchKeys.project(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId']['human-touch'].$get({ param: { projectId } }),
        HumanTouchDto,
      ),
  });
}
