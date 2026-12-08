import {
  QaChecklistItemDto,
  type GoalId,
  type ProjectId,
  type QaChecklistItemId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson } from './client';
import { useDaemon } from './provider';
import { LIST_FRESH_MS } from './queries';

export const qaChecklistKeys = {
  all: ['qa-checklist'],
  list: (projectId: ProjectId, goalId: GoalId | null) =>
    ['qa-checklist', projectId, goalId] as const,
} as const;

/**
 * A goal's QA checklist, or with no goal the project's steps in no goal: open steps first, then done
 * ones. Nothing is read while no project is chosen.
 */
export function useQaChecklist(projectId: ProjectId | null, goalId: GoalId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectId ? qaChecklistKeys.list(projectId, goalId) : ['qa-checklist', 'none'],
    queryFn: async () =>
      projectId
        ? readJson(
            await client.projects[':projectId']['qa-checklist'].$get({
              param: { projectId },
              query: goalId === null ? {} : { goalId },
            }),
            z.array(QaChecklistItemDto),
          )
        : [],
    staleTime: LIST_FRESH_MS,
    enabled: projectId !== null,
  });
}

/**
 * Ticks a step, or opens it again. The checklists show the mark at once, since the checkbox is controlled and
 * would otherwise spring back until the daemon answers, and read again afterwards: that read also undoes the mark
 * when the daemon refused it.
 */
export function useSetQaChecklistItemDone() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { readonly id: QaChecklistItemId; readonly done: boolean }) =>
      readJson(
        await client['qa-checklist'][':itemId'].$patch({
          param: { itemId: input.id },
          json: { done: input.done },
        }),
        QaChecklistItemDto,
      ),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: qaChecklistKeys.all });
      const doneAt = input.done ? new Date().toISOString() : null;
      queryClient.setQueriesData<QaChecklistItemDto[]>({ queryKey: qaChecklistKeys.all }, (items) =>
        items?.map((item) => (item.id === input.id ? { ...item, doneAt } : item)),
      );
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: qaChecklistKeys.all }),
  });
}
