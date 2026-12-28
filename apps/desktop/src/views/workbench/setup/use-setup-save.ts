import type { ProjectDto, ProjectId, ProjectPatch, WorkbenchSetupDto } from '@10db/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { passKeys } from '../../../daemon/pass-queries';
import { queryKeys, usePatchProject } from '../../../daemon/queries';
import { settledSetup } from './setup-rules';

/** A project save made from the setup, which leaves the setup and the start page's pages current. */
export function useSetupSave(projectId: ProjectId) {
  const queryClient = useQueryClient();
  const patch = usePatchProject(projectId);
  const setupKey = queryKeys.workbenchSetup(projectId);
  const reread = () => void queryClient.invalidateQueries({ queryKey: setupKey });
  const save = (body: ProjectPatch, onSaved?: () => void) => {
    patch.mutate(body, {
      onSuccess: (saved: ProjectDto) => {
        // The start page's new-pages line goes at once; the repository is read again behind it.
        queryClient.setQueryData<WorkbenchSetupDto>(setupKey, (old) =>
          old === undefined ? old : settledSetup(old, saved),
        );
        reread();
        // The start page's Pages list is the project's pages: the ones just added join it.
        void queryClient.invalidateQueries({ queryKey: passKeys.start(projectId) });
        onSaved?.();
      },
      // The builder's ticks and edits stay, but the proposal they were based on is replaced.
      onError: reread,
    });
  };
  return { save, isPending: patch.isPending, error: patch.error };
}
