import {
  UpdateFixDto,
  UpdateKind,
  UpdatesDto,
  type UpdateDto,
  type UpdateFixInput,
} from '@10db/contracts';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const updatesKeys = {
  /** A card, a reading, a Radar run or a finding moves what the Updates say. */
  all: ['updates'],
} as const;

/** The Inbox's Updates, newest first. */
export function useUpdates() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: updatesKeys.all,
    queryFn: async () => (await readJson(await client.updates.$get(), UpdatesDto)).updates,
  });
}

function marked(update: UpdateDto, read: boolean): UpdateDto {
  return update.kind === UpdateKind.Watchpoint
    ? { ...update, unread: !read, tasks: update.tasks.map((t) => ({ ...t, unread: !read })) }
    : { ...update, unread: !read };
}

/** Marks updates read or unread, up to the news each one shows now. The list says so at once. */
export function useMarkUpdates() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      updates,
      read,
    }: {
      readonly updates: readonly UpdateDto[];
      readonly read: boolean;
    }) =>
      readJson(
        await client.updates.read.$post({
          json: { rows: updates.map(({ key, at }) => ({ key, at })), read },
        }),
        UpdatesDto,
      ),
    onMutate: async ({ updates, read }) => {
      // A list on its way was read before the mark, so it would take it back.
      await queryClient.cancelQueries({ queryKey: updatesKeys.all });
      const keys = new Set(updates.map((u) => u.key));
      queryClient.setQueryData<UpdateDto[]>(updatesKeys.all, (list) =>
        list?.map((u) => (keys.has(u.key) ? marked(u, read) : u)),
      );
    },
    onSuccess: ({ updates }) => {
      // Two marks in flight: the later one's answer is the list.
      if (queryClient.isMutating({ mutationKey: updatesKeys.all }) <= 1)
        queryClient.setQueryData(updatesKeys.all, updates);
    },
    onError: (failure) => {
      void queryClient.invalidateQueries({ queryKey: updatesKeys.all });
      notifications.show({
        color: 'red',
        title: "Couldn't mark it",
        message: failure.message,
      });
    },
    mutationKey: updatesKeys.all,
  });
}

/** Files a task to fix what a run changed under a watchpoint, with the builder's note. */
export function useFileFix() {
  const { client } = useDaemon();
  return useMutation({
    mutationFn: async (input: UpdateFixInput) =>
      readJson(await client.updates.fix.$post({ json: input }), UpdateFixDto),
  });
}
