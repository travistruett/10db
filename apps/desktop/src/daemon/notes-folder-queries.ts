import { NotesFolderDto, type ProjectId } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

const notesFolderKey = (projectId: ProjectId) => ['notes-folder', projectId] as const;

/** The folder outside the repository where the project keeps its notes; a null path while it names none. */
export function useNotesFolder(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: notesFolderKey(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId']['notes-folder'].$get({ param: { projectId } }),
        NotesFolderDto,
      ),
  });
}

export function useSetNotesFolder(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (path: string | null) =>
      readJson(
        await client.projects[':projectId']['notes-folder'].$put({
          param: { projectId },
          json: { path },
        }),
        NotesFolderDto,
      ),
    onSuccess: (setting) => {
      queryClient.setQueryData(notesFolderKey(projectId), setting);
    },
  });
}
