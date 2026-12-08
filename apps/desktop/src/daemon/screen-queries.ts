import {
  type AppAnswer,
  PicturesStatusDto,
  ProjectCommandsDto,
  SignInCheckDto,
  TaskDesignCheckDto,
  TaskScreensDto,
  type DesignCheckId,
  type ProjectId,
  type TaskId,
  type TaskScreenId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { dataUrlOf } from './data-url';
import { useDaemon } from './provider';

// Workbench spec §10: a task's pictures of the builder's app, shown in its thread and its drawer, and
// Settings' line on the browser that takes them.

export const screenKeys = {
  all: ['task-screens'],
  of: (taskId: TaskId) => ['task-screens', taskId] as const,
} as const;

/**
 * While a before is being taken, the pictures are read again this often: a before that ends without a
 * picture (no page loaded, the app gone) sends no event, and the page must not hold its place for good.
 */
const BEFORE_PENDING_POLL_MS = 3_000;

/** A task's pictures, oldest first. */
export function useTaskScreens(taskId: TaskId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: taskId ? screenKeys.of(taskId) : ['task-screens', 'none'],
    queryFn: async () =>
      taskId
        ? readJson(
            await client.tasks[':taskId'].screens.$get({ param: { taskId } }),
            TaskScreensDto,
          )
        : null,
    enabled: taskId !== null,
    refetchInterval: (query) =>
      query.state.data?.beforePending === true ? BEFORE_PENDING_POLL_MS : false,
  });
}

/**
 * One picture as a data URL. A kept picture never changes, so it is read once; it is not under
 * `screenKeys.all`, which a new picture asks again.
 */
export function useScreenPicture(screenId: TaskScreenId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['screen-pictures', screenId] as const,
    queryFn: async (): Promise<string> => {
      // A pruned picture answers 404 from the daemon's error handler, not the route.
      const res: Response = await client.screens[':screenId'].$get({ param: { screenId } });
      if (!res.ok) throw new Error(`The daemon answered HTTP ${String(res.status)}`);
      return dataUrlOf(await res.blob());
    },
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
}

/** Settings › App Preview: the browser for pictures and the project's last sign-in. */
export function usePicturesStatus(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['pictures-status', projectId] as const,
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].pictures.$get({ param: { projectId } }),
        PicturesStatusDto,
      ),
    // The browser's download and a sign-in move on with no event of their own.
    refetchInterval: 5_000,
  });
}

/**
 * Check Sign-in: the daemon runs the project's dev login, signs its picture browser in and loads the
 * first routed page. A failed sign-in is an answer (`state: 'failed'`), not an error.
 */
export function useCheckSignIn() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (projectId: ProjectId) =>
      readJson(
        await client.projects[':projectId'].pictures['sign-in-check'].$post({
          param: { projectId },
        }),
        SignInCheckDto,
      ),
    onSettled: async (_check, _error, projectId) => {
      await queryClient.invalidateQueries({ queryKey: ['pictures-status', projectId] });
      await queryClient.invalidateQueries({ queryKey: projectCommandsKey(projectId) });
    },
  });
}

/** While a test of the app commands runs, its step is read again this often: a step sends no event. */
const COMMAND_TEST_POLL_MS = 2_000;

/** Every project's commands, health line included; an App Preview health event reads them again. */
export const projectCommandsKeys = { all: ['project-commands'] } as const;

const projectCommandsKey = (projectId: ProjectId) => ['project-commands', projectId] as const;

/** Settings › App Preview: each app command's last real run, and the test under way. */
export function useProjectCommands(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectCommandsKey(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].commands.$get({ param: { projectId } }),
        ProjectCommandsDto,
      ),
    refetchInterval: (query) => (query.state.data?.testing == null ? false : COMMAND_TEST_POLL_MS),
  });
}

/** The picture of the signed-in page, read again whenever it was retaken (`shotAt`). */
export function useCommandsShot(projectId: ProjectId, shotAt: string | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['project-commands-shot', projectId, shotAt] as const,
    queryFn: async (): Promise<string> => {
      const res: Response = await client.projects[':projectId'].commands.shot.$get({
        param: { projectId },
      });
      if (!res.ok) throw new Error(`The daemon answered HTTP ${String(res.status)}`);
      return dataUrlOf(await res.blob());
    },
    enabled: shotAt !== null,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
}

/** Test in a Copy: the daemon starts the test and answers at once; its steps are read by polling. */
export function useTestProjectCommands(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (answer?: AppAnswer) => {
      // The route reads an optional body itself, so the typed client has no `json` for it.
      const res: Response = await client.projects[':projectId'].commands.test.$post(
        { param: { projectId } },
        { init: { body: JSON.stringify(answer === undefined ? {} : { answer }) } },
      );
      if (!res.ok) throw new Error(`The daemon answered HTTP ${String(res.status)}`);
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: projectCommandsKey(projectId) });
    },
  });
}

export const designCheckKeys = {
  all: ['design-checks'],
  of: (taskId: TaskId) => ['design-checks', taskId] as const,
} as const;

/** A task's newest design check: its mock-up drawn, the page shot as it was, and the verdict. */
export function useTaskDesignCheck(taskId: TaskId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: designCheckKeys.of(taskId),
    queryFn: async () =>
      readJson(
        await client.tasks[':taskId']['design-checks'].$get({ param: { taskId } }),
        TaskDesignCheckDto,
      ),
  });
}

/** One picture of a design check as a data URL; a check's pictures never change, so each is read once. */
export function useDesignCheckPicture(checkId: DesignCheckId, part: 'mockup' | number) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['design-check-pictures', checkId, part] as const,
    queryFn: async (): Promise<string> => {
      const res: Response =
        part === 'mockup'
          ? await client['design-checks'][':checkId'].mockup.$get({ param: { checkId } })
          : await client['design-checks'][':checkId'].shots[':index'].$get({
              param: { checkId, index: String(part) },
            });
      if (!res.ok) throw new Error(`The daemon answered HTTP ${String(res.status)}`);
      return dataUrlOf(await res.blob());
    },
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
}
