import {
  ChangesScope,
  fromTaskRow,
  BatchDto,
  BandTrialView,
  AgentSkillStatus,
  AgentOsStatus,
  type AgentOsApply,
  BoardColumnDto,
  CleanupReport,
  InboxItemDto,
  InboxPageDto,
  InboxDelegationDto,
  type InboxDelegationInput,
  KeepAwakeStatus,
  LanePermissionsDto,
  OffsiteBackupStatus,
  PickerProposalDto,
  ProjectDto,
  ProjectViewDto,
  RunNextResult,
  AgentCopyState,
  type AgentCopy,
  SystemCheckDto,
  TaskDto,
  TaskRowDto,
  TaskStartResult,
  WorkstreamChangesDto,
  WorkstreamDto,
  WorkstreamSummaryDto,
  listReachQuery,
  OpenTaskMove,
  type BatchId,
  type BoardColumnDelete,
  type BoardColumnId,
  type BoardColumnInput,
  type BoardColumnPatch,
  type GoalId,
  type InboxAnswer,
  type InboxItemId,
  type InboxPageQuery,
  type KeepAwakeMode,
  type ListReach,
  type ProjectId,
  type ProjectInput,
  type ProjectPatch,
  type TaskId,
  type NewTaskInput,
  type TaskPatch,
  type WorkstreamId,
} from '@10db/contracts';
import {
  keepPreviousData,
  queryOptions,
  skipToken,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { z } from 'zod';
import { useRenderMode } from '../screens/render-context';
import { readJson, type DaemonClient } from './client';
import { useDaemon } from './provider';
import { patchRuns, RUN_LISTS_KEY, writeRun } from './run-live';

/** Query keys; events invalidate by prefix (`['tasks']` covers every project's task list). */
export const queryKeys = {
  projects: ['projects'],
  /** The Workbench setup read for a project (`useWorkbenchSetup`). */
  workbenchSetup: (projectId: ProjectId) => ['workbench-setup', projectId] as const,
  /** A reach beyond the default window has a key of its own, under the project's, so events refresh it too. */
  tasks: (projectId: ProjectId, reach?: ListReach) =>
    reach === undefined ? (['tasks', projectId] as const) : (['tasks', projectId, reach] as const),
  batches: (projectId: ProjectId, reach?: ListReach) =>
    reach === undefined
      ? (['batches', projectId] as const)
      : (['batches', projectId, reach] as const),
  boardColumns: (projectId: ProjectId) => ['board-columns', projectId] as const,
  /** A reach beyond the default window has a key of its own, under `['workstreams']`, so a run's change patches it too. */
  workstreams: (active: boolean, reach?: ListReach) =>
    reach === undefined
      ? (['workstreams', { active }] as const)
      : (['workstreams', { active }, reach] as const),
  /**
   * One run with its steps. Its own prefix, not under `workstreams`: the run lists are patched on every
   * context update of a working lane, and a run's steps do not change with it.
   */
  runs: ['runs'],
  run: (id: WorkstreamId | undefined) => ['runs', id] as const,
  inbox: ['inbox'],
  // Under `inbox`, so the events that refresh the open cards refresh the pages too.
  inboxPage: (query: InboxPageRead) => ['inbox', 'page', query] as const,
  workstreamChanges: (id: WorkstreamId | undefined, head: string | null, scope: ChangesScope) =>
    ['workstream-changes', id, head, scope] as const,
  keepAwake: ['keep-awake'],
  bandTrial: ['band-trial'],
  offsiteBackup: ['offsite-backup'],
  agentSkill: ['agent-skill'],
  agentOs: ['agent-os'],
  cleanupReport: ['cleanup-report'],
  lanePermissions: ['lane-permissions'],
  inboxDelegation: ['inbox-delegation'],
  system: ['system'],
  candidates: (projectId: ProjectId, size: number, goalId: GoalId | null) =>
    ['candidates', projectId, size, goalId] as const,
} as const;

const ProjectList = z.array(ProjectViewDto);
type ProjectList = z.infer<typeof ProjectList>;
const TaskRowList = z.array(TaskRowDto);
const BatchList = z.array(BatchDto);
export const WorkstreamList = z.array(WorkstreamSummaryDto);
const BoardColumnList = z.array(BoardColumnDto);
type BoardColumnList = z.infer<typeof BoardColumnList>;
const InboxList = z.array(InboxItemDto);

/** Open cards; shared by the Inbox view, the nav badge and notifications. */
export function inboxQueryOptions(client: DaemonClient) {
  return queryOptions({
    queryKey: queryKeys.inbox,
    queryFn: async () => readJson(await client.inbox.$get({ query: { state: 'OPEN' } }), InboxList),
  });
}

export function useProjects() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.projects,
    queryFn: async () => readJson(await client.projects.$get(), ProjectList),
  });
}

/** The project's task list as its rows say it; a task's description and criteria are in `useTask`. */
async function readTaskList(
  client: DaemonClient,
  projectId: ProjectId,
  reach?: ListReach,
): Promise<TaskDto[]> {
  const rows = await readJson(
    await client.projects[':projectId'].tasks.$get({
      param: { projectId },
      query: listReachQuery(reach),
    }),
    TaskRowList,
  );
  return rows.map((row) => fromTaskRow(projectId, row));
}

/**
 * The project's open tasks and its newest finished ones, plus what `reach` names: a goal's tasks, tasks by
 * ID (a view that looks a task up by ID names it, since an older finished task isn't in the default list)
 * or all of history. Each carries what the Board and the lists show; its `description`, `acceptanceCriteria`
 * and the reasons for its rigor are empty here, and `useTask` reads them.
 */
export function useTasks(projectId: ProjectId | null, reach?: ListReach) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectId ? queryKeys.tasks(projectId, reach) : ['tasks', 'none'],
    queryFn: async () => (projectId ? readTaskList(client, projectId, reach) : []),
    staleTime: LIST_FRESH_MS,
    enabled: projectId !== null,
    placeholderData: keepWithinProject(projectId),
  });
}

/** The read of a project's default task list, shared by `useTasks` and the Board's prefetch. */
export function projectTasksQuery(client: DaemonClient, projectId: ProjectId) {
  return queryOptions({
    queryKey: queryKeys.tasks(projectId),
    queryFn: () => readTaskList(client, projectId),
    staleTime: LIST_FRESH_MS,
  });
}

/**
 * The reach a view passes to `useTasks` and `useBatches` to find tasks it knows by ID: none while the
 * project's list already has them all, so the view shares that list, and otherwise the ones it lacks,
 * which are tasks finished long ago.
 */
export function useNamedReach(
  projectId: ProjectId | null,
  ids: readonly TaskId[],
): ListReach | undefined {
  const listed = useTasks(projectId);
  if (listed.data === undefined || ids.length === 0) return undefined;
  const have = new Set(listed.data.map((t) => t.id));
  const missing = ids.filter((id) => !have.has(id));
  return missing.length === 0 ? undefined : { taskIds: missing };
}

/**
 * While a wider reach loads, a project's list keeps showing what it had; another project's list never
 * stands in for it.
 */
function keepWithinProject<T>(projectId: ProjectId | null) {
  return (previous: T | undefined, previousQuery: { readonly queryKey: QueryKey } | undefined) =>
    previousQuery?.queryKey[1] === projectId ? previous : undefined;
}

/**
 * One task whole, as its drawer shows it: the description, the criteria and why it has its rigor. Under
 * `['tasks']`, so whatever refreshes the lists refreshes it.
 */
export function useTask(taskId: TaskId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['tasks', 'task', taskId],
    queryFn: async () =>
      taskId
        ? readJson(await client.tasks[':taskId'].$get({ param: { taskId } }), TaskDto)
        : undefined,
    enabled: taskId !== null,
  });
}

/**
 * The tasks of several projects at once, in the order given. A link names a task by ID alone, so
 * finding its project means asking each one; the entries share the cache of `useTasks`.
 */
export function useTasksOfProjects(projectIds: readonly ProjectId[]) {
  const { client } = useDaemon();
  return useQueries({
    queries: projectIds.map((projectId) => ({
      queryKey: queryKeys.tasks(projectId),
      queryFn: () => readTaskList(client, projectId),
    })),
  });
}

/** The batches of several projects at once, in the order given; the entries share the cache of `useBatches`. */
export function useBatchesOfProjects(projectIds: readonly ProjectId[]) {
  const { client } = useDaemon();
  return useQueries({
    queries: projectIds.map((projectId) => ({
      queryKey: queryKeys.batches(projectId),
      queryFn: async () =>
        readJson(
          await client.projects[':projectId'].batches.$get({ param: { projectId }, query: {} }),
          BatchList,
        ),
    })),
  });
}

/**
 * The project's unfinished batches and those its listed tasks ran in, newest first; the board finds each
 * task's pull request among them. A view that asks `useTasks` for a `reach` asks here for the same one, so
 * a task and its batch arrive together.
 */
export function useBatches(projectId: ProjectId | null, reach?: ListReach) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectId ? queryKeys.batches(projectId, reach) : ['batches', 'none'],
    queryFn: async () => (projectId ? readBatches(client, projectId, reach) : []),
    staleTime: LIST_FRESH_MS,
    enabled: projectId !== null,
    placeholderData: keepWithinProject(projectId),
  });
}

async function readBatches(client: DaemonClient, projectId: ProjectId, reach?: ListReach) {
  return readJson(
    await client.projects[':projectId'].batches.$get({
      param: { projectId },
      query: listReachQuery(reach),
    }),
    BatchList,
  );
}

/** The read of a project's default batch list, shared by `useBatches` and the Board's prefetch. */
export function projectBatchesQuery(client: DaemonClient, projectId: ProjectId) {
  return queryOptions({
    queryKey: queryKeys.batches(projectId),
    queryFn: () => readBatches(client, projectId),
    staleTime: LIST_FRESH_MS,
  });
}

/**
 * How long a read of the Board's lists is trusted when a view mounts. A change reaches them as an event
 * that invalidates them (`INVALIDATIONS`), so a view that mounts right after a prefetch shows it as it is
 * instead of reading again and drawing twice.
 */
export const LIST_FRESH_MS = 30_000;
const BOARD_COLUMNS_STALE_MS = 5 * 60_000;

/**
 * The read of a project's board columns, shared by `useBoardColumns` and the Board's prefetch. Columns
 * change only when the builder edits them, and that edit patches this query, so a read stays fresh for
 * minutes instead of refetching on every visit to the Board.
 */
export function boardColumnsQuery(client: DaemonClient, projectId: ProjectId) {
  return queryOptions({
    queryKey: queryKeys.boardColumns(projectId),
    queryFn: () => readBoardColumns(client, projectId),
    staleTime: BOARD_COLUMNS_STALE_MS,
  });
}

async function readBoardColumns(client: DaemonClient, projectId: ProjectId) {
  return readJson(
    await client.projects[':projectId']['board-columns'].$get({ param: { projectId } }),
    BoardColumnList,
  );
}

export function useBoardColumns(projectId: ProjectId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectId ? queryKeys.boardColumns(projectId) : ['board-columns', 'none'],
    queryFn: async () => (projectId ? readBoardColumns(client, projectId) : []),
    staleTime: BOARD_COLUMNS_STALE_MS,
    enabled: projectId !== null,
  });
}

/**
 * The runs that are not finished (`active`), or the run list: every run not finished, the latest run of each
 * task the task list holds (`useTasks`) and every run of a task or goal a `reach` names. A view that reads a
 * task with a reach reads the runs with the same one, so a task and its run arrive together. A run's change is
 * patched into the list (`run-live.ts`), not read again.
 */
export function useWorkstreams(filter: { readonly active: boolean }, reach?: ListReach) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: queryKeys.workstreams(filter.active, reach),
    queryFn: () => readWorkstreams(client, filter.active, reach),
    staleTime: LIST_FRESH_MS,
    // A reach's first read starts from the default list, which holds each listed task's latest run, so a
    // drawer or a goal's page shows its runs at once instead of an empty list.
    placeholderData: (previous) =>
      previous ??
      (reach === undefined
        ? undefined
        : queryClient.getQueryData<WorkstreamSummaryDto[]>(queryKeys.workstreams(filter.active))),
  });
}

async function readWorkstreams(client: DaemonClient, active: boolean, reach?: ListReach) {
  return readJson(
    await client.workstreams.$get({ query: { active: String(active), ...listReachQuery(reach) } }),
    WorkstreamList,
  );
}

/** The read of the run list without a reach, shared by `useWorkstreams` and the Board's prefetch. */
export function workstreamListQuery(client: DaemonClient, active: boolean) {
  return queryOptions({
    queryKey: queryKeys.workstreams(active),
    queryFn: () => readWorkstreams(client, active),
    staleTime: LIST_FRESH_MS,
  });
}

/**
 * One run with its steps: the plan, review rounds and results the run list leaves out. A view that says
 * something from a run's steps reads it here; undefined reads nothing.
 */
export function useWorkstream(id: WorkstreamId | undefined) {
  const { client } = useDaemon();
  return useQuery(workstreamQuery(client, id));
}

/** The read of one run, shared by `useWorkstream` and the views that read the steps of many runs. */
export function workstreamQuery(client: DaemonClient, id: WorkstreamId | undefined) {
  return queryOptions({
    queryKey: queryKeys.run(id),
    queryFn:
      id === undefined
        ? skipToken
        : async () =>
            readJson(await client.workstreams[':id'].$get({ param: { id } }), WorkstreamDto),
  });
}

/** The read of what a workstream changed, shared by the view and a prefetch of it. */
export function workstreamChangesQuery(
  client: DaemonClient,
  id: WorkstreamId | undefined,
  head: string | null,
  scope: ChangesScope,
) {
  return queryOptions({
    queryKey: queryKeys.workstreamChanges(id, head, scope),
    queryFn:
      id === undefined
        ? skipToken
        : async () =>
            readJson(
              await client.workstreams[':id'].changes.$get({ param: { id }, query: { scope } }),
              WorkstreamChangesDto,
            ),
  });
}

/**
 * What a workstream changed since it started: the diff a finished, ungated task is checked by. It is
 * keyed by the head the card names, so a new round never shows the previous round's diff.
 *
 * A view that follows a running task (`follow`) keys it by the run's last change instead, which moves
 * often: while the newer read is on its way, the same workstream and scope's last diff stays on screen.
 */
export function useWorkstreamChanges(
  id: WorkstreamId | undefined,
  head: string | null,
  scope: ChangesScope = ChangesScope.All,
  follow = false,
) {
  const { client } = useDaemon();
  return useQuery({
    ...workstreamChangesQuery(client, id, head, scope),
    placeholderData: (previous, previousQuery) =>
      follow && previousQuery?.queryKey[1] === id && previousQuery?.queryKey[3] === scope
        ? previous
        : undefined,
  });
}

export function useInbox() {
  const { client } = useDaemon();
  // The Inbox is every project's; a frame drawn for a session shows only that session's project (§5.5).
  const projectId = useRenderMode()?.projectId;
  return useQuery({
    ...inboxQueryOptions(client),
    select: (items) =>
      projectId === undefined ? items : items.filter((item) => item.projectId === projectId),
  });
}

/** What `useInboxPage` sends: the fields the query key holds are the fields the request carries. */
export type InboxPageRead = Omit<InboxPageQuery, 'q' | 'since' | 'after' | 'card'>;

/**
 * One page of open, waiting or resolved cards, filtered, sorted and counted by the daemon. A frame drawn
 * for a session asks for that session's project only (§5.5), whatever project the query names.
 */
export function useInboxPage(query: InboxPageRead) {
  const { client } = useDaemon();
  const renderProject = useRenderMode()?.projectId;
  const asked: InboxPageRead =
    renderProject === undefined ? query : { ...query, project: renderProject };
  return useQuery({
    queryKey: queryKeys.inboxPage(asked),
    queryFn: async () =>
      readJson(
        await client.inbox.page.$get({
          query: {
            state: asked.state,
            ...(asked.page === undefined ? {} : { page: asked.page }),
            pageSize: String(asked.pageSize),
            ...(asked.project === undefined ? {} : { project: asked.project }),
            ...(asked.kind === undefined ? {} : { kind: asked.kind }),
            ...(asked.outcome === undefined ? {} : { outcome: asked.outcome }),
            ...(asked.person === undefined ? {} : { person: asked.person }),
            ...(asked.sort === undefined ? {} : { sort: asked.sort }),
            ...(asked.dir === undefined ? {} : { dir: asked.dir }),
          },
        }),
        InboxPageDto,
      ),
    placeholderData: keepPreviousData,
  });
}

export function useKeepAwake() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.keepAwake,
    queryFn: async () => readJson(await client.settings['keep-awake'].$get(), KeepAwakeStatus),
  });
}

export function useBandTrial() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.bandTrial,
    queryFn: async () => readJson(await client.settings['band-trial'].$get(), BandTrialView),
  });
}

export function useOffsiteBackup() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.offsiteBackup,
    queryFn: async () =>
      readJson(await client.settings['offsite-backup'].$get(), OffsiteBackupStatus),
  });
}

export function useAgentSkill() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.agentSkill,
    queryFn: async () => readJson(await client.settings['agent-skill'].$get(), AgentSkillStatus),
  });
}

export function useAgentOs() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.agentOs,
    queryFn: async () => readJson(await client.settings['agent-os'].$get(), AgentOsStatus),
  });
}

/** Settings › Capacity › Cleanup: what the cleanup of finished work removed (`GET /settings/cleanup`). */
export function useCleanupReport() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.cleanupReport,
    queryFn: async () => readJson(await client.settings.cleanup.$get(), CleanupReport),
  });
}

/** How often the pinned agent copies are asked about: quickly while one is being downloaded, rarely after. */
const AGENT_FETCHING_POLL_MS = 3_000;
const AGENT_RELEASE_POLL_MS = 10 * 60_000;

/**
 * The daemon's startup check: login-env status and the tools the daemon runs. The pinned Claude Code and
 * Codex are read again, since one may be fetching and a newer release can come out while the app is open.
 * A screen's frame never asks: its token may not read `/system`, and the refusal would fail the screen.
 */
export function useSystemCheck() {
  const { client } = useDaemon();
  const frame = useRenderMode() !== null;
  return useQuery({
    queryKey: queryKeys.system,
    enabled: !frame,
    queryFn: async () => readJson(await client.system.$get({ query: {} }), SystemCheckDto),
    staleTime: Infinity,
    refetchInterval: (query) =>
      query.state.data?.agents?.some((agent) => agent.state === AgentCopyState.Fetching)
        ? AGENT_FETCHING_POLL_MS
        : AGENT_RELEASE_POLL_MS,
  });
}

/** Probes the tools and gh's login again (`GET /system?recheck=1`) and replaces the system query's data with the answer. */
export function useRecheckSystem() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(await client.system.$get({ query: { recheck: '1' } }), SystemCheckDto),
    onSuccess: (check) => {
      queryClient.setQueryData(queryKeys.system, check);
    },
  });
}

/** Turns "Update Claude Code and Codex by itself" on or off, or null for the default; the answer is the system check. */
export function useSetAgentUpdates() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean | null) =>
      readJson(await client.settings['agent-updates'].$put({ json: { enabled } }), SystemCheckDto),
    onSuccess: (check) => {
      queryClient.setQueryData(queryKeys.system, check);
    },
  });
}

/**
 * Clears a set-aside release of one agent and fetches its copy again, refused or not; the answer is the
 * system check.
 */
export function useFetchAgentAgain() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (tool: AgentCopy['tool']) =>
      readJson(
        await client.system.agents[':tool']['fetch-again'].$post({ param: { tool } }),
        SystemCheckDto,
      ),
    onSuccess: (check) => {
      queryClient.setQueryData(queryKeys.system, check);
    },
  });
}

/**
 * Starts reading again the lists a mutation changed, without waiting for them. TanStack Query waits on a
 * promise an `onSuccess` returns, so returning one would hold the mutation, its spinner and its caller's
 * `onSuccess` until every list is read again.
 */
function refetchInBackground(queryClient: QueryClient, keys: readonly QueryKey[]): void {
  for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
}

/** Writes a workstream a mutation returned into every cached run list, so a row shows it at once and no list is read again. */
function writeWorkstream(queryClient: QueryClient, saved: WorkstreamDto): void {
  writeRun(queryClient, WorkstreamSummaryDto.parse(saved));
}

/** Writes the context a run has used into every cached run list. */
export function writeWorkstreamContext(
  queryClient: QueryClient,
  workstreamId: WorkstreamId,
  contextPct: number,
): void {
  patchRuns(queryClient, (run) => run.id === workstreamId, { contextPct });
}

/** Writes a task a mutation returned into its detail and its project's list. */
function writeTask(queryClient: QueryClient, saved: TaskDto): void {
  queryClient.setQueryData<TaskDto>(['tasks', 'task', saved.id], saved);
  queryClient.setQueryData<TaskDto[]>(queryKeys.tasks(saved.projectId), (tasks) =>
    tasks?.map((task) => (task.id === saved.id ? { ...task, ...saved } : task)),
  );
}

/**
 * Writes a batch a mutation returned into its project's batch list. The daemon fills in how the base
 * lands pull requests only where it lists batches, so the listed batch's answer stays.
 */
function writeBatch(queryClient: QueryClient, saved: BatchDto): void {
  queryClient.setQueryData<BatchDto[]>(queryKeys.batches(saved.projectId), (batches) =>
    batches?.map((batch) =>
      batch.id === saved.id
        ? {
            ...saved,
            landingProtection: batch.landingProtection,
            landingInLine: batch.landingInLine,
          }
        : batch,
    ),
  );
}

export function useCreateProject() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ProjectInput) =>
      readJson(await client.projects.$post({ json: input }), ProjectDto),
    onSuccess: () => {
      refetchInBackground(queryClient, [queryKeys.projects]);
    },
  });
}

export function useCreateTask(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: NewTaskInput) =>
      readJson(
        await client.projects[':projectId'].tasks.$post({ param: { projectId }, json: input }),
        TaskDto,
      ),
    onSuccess: () => {
      refetchInBackground(queryClient, [['tasks']]);
    },
  });
}

/** A start changes the task's run, its column and the project's batch, and a refused one raises an Inbox card. */
const START_VIEWS: readonly QueryKey[] = [
  queryKeys.inbox,
  ['tasks'],
  queryKeys.projects,
  ['batches'],
];

/**
 * A start answers the run it made, which joins the run lists; one that joined a batch answers the batch, and
 * its runs arrive with their own events.
 */
function writeStarted(queryClient: QueryClient, started: TaskStartResult): void {
  if ('taskId' in started) writeWorkstream(queryClient, started);
}

export function useStartTask() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: TaskId) =>
      readJson(await client.tasks[':taskId'].start.$post({ param: { taskId } }), TaskStartResult),
    onSuccess: (started) => {
      writeStarted(queryClient, started);
      refetchInBackground(queryClient, START_VIEWS);
    },
  });
}

/**
 * Starts a task whose latest run failed in an open batch over from the base branch, where Start
 * would continue the run in that batch.
 */
export function useStartTaskOver() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: TaskId) =>
      readJson(
        await client.tasks[':taskId'].start.$post(
          { param: { taskId } },
          // `init.headers` would replace the client's, token included, so only the body is set; the
          // daemon reads a start's body as text.
          { init: { body: JSON.stringify({ fresh: true }) } },
        ),
        TaskStartResult,
      ),
    onSuccess: (started) => {
      writeStarted(queryClient, started);
      refetchInBackground(queryClient, START_VIEWS);
    },
  });
}

/** Puts a queued task first in line for the next free lane. */
export function useRunNext() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: TaskId) =>
      readJson(
        await client.tasks[':taskId']['run-next'].$post({ param: { taskId } }),
        RunNextResult,
      ),
    onSuccess: (result) => {
      writeWorkstream(queryClient, result.workstream);
      refetchInBackground(queryClient, [['tasks']]);
    },
  });
}

/** A hold or a removal changes the task's run, its column and, for a removed run, its batch. */
const TASK_VIEWS: readonly QueryKey[] = [['tasks'], queryKeys.projects, ['batches']];

/** Sets a started task that has not run aside (`POST /tasks/:taskId/hold`): its run leaves the queue and keeps its worktree. */
export function useHoldTask() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: TaskId) =>
      readJson(await client.tasks[':taskId'].hold.$post({ param: { taskId } }), WorkstreamDto),
    onSuccess: (saved) => {
      writeWorkstream(queryClient, saved);
      refetchInBackground(queryClient, TASK_VIEWS);
    },
  });
}

/**
 * A close or remove's input: the task, or the task and the order to release the open tasks that wait on it
 * (the daemon refuses a task something waits on without it) and, for a remove, to discard its saved work.
 */
export type RetireTaskInput =
  | TaskId
  | {
      readonly taskId: TaskId;
      readonly releaseDependents?: true;
      readonly discardSavedWork?: true;
    };

function retireRequest(input: RetireTaskInput) {
  return { param: { taskId: typeof input === 'string' ? input : input.taskId } };
}

/** The route's body is sent only when an order is given; the daemon reads an empty body as a plain call. */
function retireOptions(input: RetireTaskInput) {
  // `init.headers` would replace the client's, token included, so only the body is set.
  if (typeof input === 'string') return undefined;
  const { releaseDependents, discardSavedWork } = input;
  return { init: { body: JSON.stringify({ releaseDependents, discardSavedWork }) } };
}

/** Removes a task that has not run (`POST /tasks/:taskId/remove`); a held one takes its worktree and branch with it. */
export function useRemoveTask() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: RetireTaskInput) =>
      readJson(
        await client.tasks[':taskId'].remove.$post(retireRequest(input), retireOptions(input)),
        // The answer's `released` list is dropped by the parse: the lists are read again below.
        TaskDto,
      ),
    onSuccess: (saved) => {
      writeTask(queryClient, saved);
      refetchInBackground(queryClient, TASK_VIEWS);
    },
  });
}

/** Closes a task whose run failed; it leaves the Board, its run stays in Factory. */
export function useCloseTask() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: RetireTaskInput) =>
      readJson(
        await client.tasks[':taskId'].close.$post(retireRequest(input), retireOptions(input)),
        // The answer's `released` list is dropped by the parse: the lists are read again below.
        TaskDto,
      ),
    onSuccess: (saved) => {
      writeTask(queryClient, saved);
      refetchInBackground(queryClient, [['tasks'], ['candidates']]);
    },
  });
}

/** Opens a task again after its pull request closed without merging; it returns to Ready or Backlog. */
export function useReopenTask() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: TaskId) =>
      readJson(await client.tasks[':taskId'].reopen.$post({ param: { taskId } }), TaskDto),
    onSuccess: (saved) => {
      writeTask(queryClient, saved);
      // The one mutation that reads the run lists again: a settled task the window left out comes back, and
      // its run with it, which no run event announces.
      refetchInBackground(queryClient, [['tasks'], ['candidates'], RUN_LISTS_KEY]);
    },
  });
}

/** A batch action changes the project's strip and its tasks' columns; its runs follow with their own events. */
const BATCH_VIEWS: readonly QueryKey[] = [queryKeys.projects, ['batches'], ['tasks']];

export function useShipBatch() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (batchId: BatchId) =>
      readJson(await client.batches[':batchId'].ship.$post({ param: { batchId } }), BatchDto),
    onSuccess: (saved) => {
      writeBatch(queryClient, saved);
      refetchInBackground(queryClient, BATCH_VIEWS);
    },
  });
}

export function useAbandonBatch() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (batchId: BatchId) =>
      readJson(await client.batches[':batchId'].abandon.$post({ param: { batchId } }), BatchDto),
    onSuccess: (saved) => {
      writeBatch(queryClient, saved);
      refetchInBackground(queryClient, BATCH_VIEWS);
    },
  });
}

export function useCancelWorkstream() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: WorkstreamId) =>
      readJson(await client.workstreams[':id'].cancel.$post({ param: { id } }), WorkstreamDto),
    onSuccess: (saved) => {
      writeWorkstream(queryClient, saved);
      refetchInBackground(queryClient, [['tasks']]);
    },
  });
}

export function useRetryWorkstream() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, note }: { readonly id: WorkstreamId; readonly note?: string }) =>
      readJson(
        await client.workstreams[':id'].retry.$post({
          param: { id },
          json: note ? { note } : {},
        }),
        WorkstreamDto,
      ),
    onSuccess: (saved) => {
      writeWorkstream(queryClient, saved);
      refetchInBackground(queryClient, [['tasks']]);
    },
  });
}

export function useAnswerInbox() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      answer,
    }: {
      readonly id: InboxItemId;
      readonly answer: InboxAnswer;
    }) =>
      readJson(
        await client.inbox[':id'].answer.$post({ param: { id }, json: answer }),
        InboxItemDto,
      ),
    onSuccess: () => {
      refetchInBackground(queryClient, [queryKeys.inbox]);
    },
  });
}

export function useLanePermissions() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.lanePermissions,
    queryFn: async () =>
      readJson(await client.settings['lane-permissions'].$get(), LanePermissionsDto),
  });
}

export function useSetLanePermissions() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (autoMode: boolean) =>
      readJson(
        await client.settings['lane-permissions'].$put({ json: { autoMode } }),
        LanePermissionsDto,
      ),
    onSuccess: (status) => {
      queryClient.setQueryData(queryKeys.lanePermissions, status);
    },
  });
}

/** The card kinds the builder lets a coordinating agent answer for them now; null when none. */
export function useInboxDelegation() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.inboxDelegation,
    queryFn: async () =>
      readJson(await client.settings['inbox-delegation'].$get(), InboxDelegationDto),
  });
}

export function useSetInboxDelegation() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (json: InboxDelegationInput) =>
      readJson(await client.settings['inbox-delegation'].$put({ json }), InboxDelegationDto),
    onSuccess: (status) => {
      queryClient.setQueryData(queryKeys.inboxDelegation, status);
    },
  });
}

export function useSetKeepAwake() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (mode: KeepAwakeMode) =>
      readJson(await client.settings['keep-awake'].$put({ json: { mode } }), KeepAwakeStatus),
    onSuccess: (status) => {
      queryClient.setQueryData(queryKeys.keepAwake, status);
    },
  });
}

/** Null stops copying; the daemon refuses a folder it did not offer. */
export function useSetOffsiteBackup() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (folder: string | null) =>
      readJson(
        await client.settings['offsite-backup'].$put({ json: { folder } }),
        OffsiteBackupStatus,
      ),
    onSuccess: (status) => {
      queryClient.setQueryData(queryKeys.offsiteBackup, status);
    },
  });
}

export function useSetAgentSkill() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) =>
      readJson(await client.settings['agent-skill'].$put({ json: { enabled } }), AgentSkillStatus),
    onSuccess: (status) => {
      queryClient.setQueryData(queryKeys.agentSkill, status);
    },
  });
}

/** Null returns to the default folder; the daemon refuses a path that is not a whole one. */
export function useSetAgentOsFolder() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (folder: string | null) =>
      readJson(await client.settings['agent-os'].$put({ json: { folder } }), AgentOsStatus),
    onSuccess: (status) => {
      queryClient.setQueryData(queryKeys.agentOs, status);
    },
  });
}

/** Takes agent-os's words for one principle; the daemon refuses words agent-os no longer says. */
export function useApplyAgentOs() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: AgentOsApply) =>
      readJson(await client['agent-os'].apply.$post({ json: input }), AgentOsStatus),
    // A refusal means the card is out of date, so both outcomes read it again.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox });
    },
  });
}

export function useCreateBoardColumn(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: BoardColumnInput) =>
      readJson(
        await client.projects[':projectId']['board-columns'].$post({
          param: { projectId },
          json: input,
        }),
        BoardColumnDto,
      ),
    onSuccess: (created) => {
      queryClient.setQueryData<BoardColumnList>(queryKeys.boardColumns(projectId), (columns) =>
        columns ? [...columns, created] : columns,
      );
      refetchInBackground(queryClient, [['board-columns']]);
    },
  });
}

/** Writes a project's columns as a save returned them, so the board shows them before the read again. */
function writeBoardColumns(queryClient: QueryClient, columns: BoardColumnList): void {
  const first = columns[0];
  if (first !== undefined) {
    queryClient.setQueryData<BoardColumnList>(queryKeys.boardColumns(first.projectId), columns);
  }
}

export function usePatchBoardColumn() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      readonly id: BoardColumnId;
      readonly patch: BoardColumnPatch;
    }) =>
      readJson(
        await client['board-columns'][':columnId'].$patch({ param: { columnId: id }, json: patch }),
        BoardColumnList,
      ),
    onSuccess: (columns) => {
      writeBoardColumns(queryClient, columns);
      refetchInBackground(queryClient, [['board-columns']]);
    },
  });
}

export function useDeleteBoardColumn() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      moveTasksTo,
    }: {
      readonly id: BoardColumnId;
      readonly moveTasksTo: BoardColumnDelete['moveTasksTo'];
    }) =>
      readJson(
        await client['board-columns'][':columnId'].delete.$post({
          param: { columnId: id },
          json: { moveTasksTo },
        }),
        BoardColumnList,
      ),
    onSuccess: (columns) => {
      writeBoardColumns(queryClient, columns);
      refetchInBackground(queryClient, [['board-columns'], ['tasks']]);
    },
  });
}

/**
 * What Move Open Tasks would do for the project's saved Where Tasks Work, without writing. It sits under
 * the project's task lists, so every task event reads it again.
 */
export function useOpenTaskMovePreview(projectId: ProjectId, workspaceMode: string) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: [...queryKeys.tasks(projectId), 'placement-move', workspaceMode],
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].placement.$post({
          param: { projectId },
          json: { dryRun: true },
        }),
        OpenTaskMove,
      ),
  });
}

/** Move Open Tasks: moves the open tasks that may move to the project's saved Where Tasks Work. */
export function useMoveOpenTasks(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(
        await client.projects[':projectId'].placement.$post({ param: { projectId }, json: {} }),
        OpenTaskMove,
      ),
    onSuccess: () => {
      refetchInBackground(queryClient, [queryKeys.tasks(projectId)]);
    },
  });
}

export function usePatchProject(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: ProjectPatch) =>
      readJson(
        await client.projects[':projectId'].$patch({ param: { projectId }, json: patch }),
        ProjectDto,
      ),
    onSuccess: (saved) => {
      // Written at once: a settings page compares its draft with the cached project, and would show the
      // save as unsaved until the list is read again.
      queryClient.setQueryData<ProjectList>(queryKeys.projects, (projects) =>
        projects?.map((project) => (project.id === saved.id ? { ...project, ...saved } : project)),
      );
      refetchInBackground(queryClient, [queryKeys.projects]);
      // A saved project makes the setup read of it stale: an Apply must not send an old proposal over it.
      // A read on its way is cancelled first, since it saw the project before the save and would land as
      // fresh. A setup on screen is read again at once, any other when it is next asked for.
      const setup = { queryKey: queryKeys.workbenchSetup(projectId) };
      void queryClient.cancelQueries(setup).then(() => queryClient.invalidateQueries(setup));
    },
  });
}

/**
 * The picker's proposal for the batch sheet: the project's Ready tasks, each with its step plan.
 * With a `goalId` the pool is that goal's tasks alone.
 */
export function useCandidates(
  projectId: ProjectId,
  size: number,
  enabled: boolean,
  goalId: GoalId | null = null,
) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: queryKeys.candidates(projectId, size, goalId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].candidates.$get({
          param: { projectId },
          query: { size: String(size), ...(goalId ? { goalId } : {}) },
        }),
        PickerProposalDto,
      ),
    enabled,
  });
}

export function usePatchTask() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskId, patch }: { readonly taskId: TaskId; readonly patch: TaskPatch }) =>
      readJson(await client.tasks[':taskId'].$patch({ param: { taskId }, json: patch }), TaskDto),
    onSuccess: (saved) => {
      // Written at once, so a field shows what was saved rather than what it held before.
      writeTask(queryClient, saved);
      // A new rigor or kind re-plans the task's steps.
      refetchInBackground(queryClient, [['tasks'], ['candidates']]);
    },
  });
}
