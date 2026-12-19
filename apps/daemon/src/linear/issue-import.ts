import {
  ConflictError,
  DEFAULT_BOARD_COLUMN,
  ExternalKind,
  ExternalLink,
  InvalidError,
  LINEAR_ISSUE_LIST_MAX,
  LinearSkipReason,
  NewTaskInput,
  TaskStatus,
  UpstreamError,
  clipText,
  processOnly,
  type ExternalLink as ExternalLinkValue,
  type BoardColumnId,
  type LinearImportRequest,
  type LinearImportResult,
  type LinearImportUndoResult,
  type LinearIssueRow,
  type LinearIssuesDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  cancelNeverStartedTask,
  getProject,
  getTaskByExternal,
  iceboxColumnId,
  insertBoardColumn,
  insertTask,
  getBoardColumn,
  getTasks,
  liveTaskIdsByExternal,
  openWaitsOn,
} from '@10db/db';
import type { StateStore } from '../events';
import { proposePlacement } from '../placement';
import {
  LinearReadError,
  createLinearReadClient,
  type LinearImportIssue,
  type LinearReadClient,
} from './read-client';
import { LinearKeyUnusableError, type LinearProjectKeys } from './read-service';
import { clippedDescription, oneLineOf } from './issue-description';
import { readIssueText } from './issue-text';
import { planText } from './plan-text';

/** A task's title is cut here; the whole title then opens its description. */
const TASK_TITLE_MAX = 80;
/** The judge picks the areas of this many tasks at once, for at most this long in all. */
const AREA_PARALLEL = 5;
const AREA_BUDGET_MS = 20_000;
const OPEN_TYPES: readonly string[] = ['triage', 'backlog', 'unstarted', 'started'];

/** The chosen issues as a Plan session reads them. */
export interface PlanRead {
  /** How many issues the session is about. */
  readonly count: number;
  /** The issues' text, as data. */
  readonly text: string;
}

export interface LinearIssueImport {
  /** The open issues the project's key sees, with what each already is on the Board. */
  list(projectId: ProjectId): Promise<LinearIssuesDto>;
  /** Reads the chosen issues again and writes every task in one transaction. */
  importIssues(projectId: ProjectId, request: LinearImportRequest): Promise<LinearImportResult>;
  /** Removes the tasks of an import that never started, in one write. */
  undo(projectId: ProjectId, taskIds: readonly TaskId[]): LinearImportUndoResult;
  /** The text of the chosen issues for a Plan session, read with the key. */
  readForPlan(projectId: ProjectId, issueIds: readonly string[]): Promise<PlanRead>;
}

export interface LinearIssueImportDeps {
  readonly state: StateStore;
  readonly keys: LinearProjectKeys;
  readonly send: typeof fetch;
  /** The areas for a task with none of its own: the judge's pick, else the catch-all. Never throws. */
  readonly areasFor: (
    projectId: ProjectId,
    text: {
      readonly title: string;
      readonly description: string;
      readonly acceptanceCriteria: readonly string[];
    },
  ) => Promise<string[]>;
  /** Asks the scheduler to look at the board again after tasks were written. */
  readonly requestTick?: () => void;
}

function linkOf(issue: LinearImportIssue): ExternalLinkValue | null {
  const link = ExternalLink.safeParse({
    kind: ExternalKind.Linear,
    id: issue.key,
    issueId: issue.id,
    url: issue.url,
  });
  return link.success ? link.data : null;
}

/** A Linear title as a task title: one line, cut to the limit, and the whole title opening the description when it was cut. */
function titleOf(issue: LinearImportIssue): { title: string; lead: string } {
  const whole = oneLineOf(issue.title) || issue.key;
  const title = clipText(whole, TASK_TITLE_MAX);
  return { title, lead: title === whole ? '' : `${whole}\n\n` };
}

/** `error` as one the HTTP layer answers: a key that can't be used is a 409. */
function refused(error: unknown): Error {
  // The form shows the problem beside a Replace Key button, so the message leaves out where to replace it.
  if (error instanceof LinearKeyUnusableError)
    return new ConflictError(`This project's Linear key ${error.why}.`);
  if (error instanceof LinearReadError)
    return error.code === 'unauthorized'
      ? new ConflictError('Linear refused the key.')
      : new UpstreamError(error.message);
  return error instanceof Error ? error : new UpstreamError('Linear could not be read.');
}

/** `run` over `items`, `AREA_PARALLEL` at a time, until the budget ends; the rest get `fallback`. */
async function inGroups<T, R>(
  items: readonly T[],
  run: (item: T) => Promise<R>,
  fallback: (item: T) => R,
): Promise<R[]> {
  const deadline = AbortSignal.timeout(AREA_BUDGET_MS);
  const ended = new Promise<'ended'>((resolve) => {
    deadline.addEventListener('abort', () => {
      resolve('ended');
    });
  });
  const results: R[] = [];
  for (let at = 0; at < items.length; at += AREA_PARALLEL) {
    const group = items.slice(at, at + AREA_PARALLEL);
    if (deadline.aborted) {
      results.push(...group.map(fallback));
      continue;
    }
    const answered = await Promise.race([Promise.all(group.map(run)), ended]);
    if (answered === 'ended') results.push(...group.map(fallback));
    else results.push(...answered);
  }
  return results;
}

export function createLinearIssueImport(deps: LinearIssueImportDeps): LinearIssueImport {
  const { state } = deps;

  /** The project's key as a client. With no key, nothing here reads Linear: the account's sign-in never stands in. */
  const clientOf = async (projectId: ProjectId): Promise<LinearReadClient> => {
    getProject(state.db, projectId);
    if (!deps.keys.keyed(projectId))
      throw new ConflictError(
        'Importing from a list needs a Linear key. Connect one under Settings › This Project › Linear.',
      );
    try {
      const key = await deps.keys.useKey(projectId);
      return createLinearReadClient(deps.send, key.apiKey);
    } catch (error) {
      throw refused(error);
    }
  };

  const guarded = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (error) {
      throw refused(error);
    }
  };

  return {
    async list(projectId) {
      const client = await clientOf(projectId);
      const [identity, open] = await guarded(
        async () =>
          [await client.identity(), await client.openIssues(LINEAR_ISSUE_LIST_MAX)] as const,
      );
      const onBoard = liveTaskIdsByExternal(state.db, projectId, ExternalKind.Linear);
      const issues = open.issues.map((issue): LinearIssueRow => {
        const text = readIssueText(issue.description);
        return {
          id: issue.id,
          key: issue.key,
          title: issue.title,
          url: issue.url,
          status: issue.status,
          labels: [...issue.labels],
          project: issue.project,
          milestone: issue.milestone,
          parentKey: issue.parentKey,
          openSubIssues: issue.openSubIssues,
          subIssuesMore: issue.subIssuesMore,
          assignee: issue.assignee,
          assignedToKeyOwner: issue.assignee?.id === identity.viewerId,
          blockedBy: [...issue.blockedBy],
          taskId: onBoard.get(issue.key) ?? onBoard.get(issue.id) ?? null,
          why: text.why,
          criteria: [...text.criteria],
          createdAt: issue.createdAt,
        };
      });
      return {
        issues,
        truncated: open.truncated,
        cutBy: open.cutBy,
        workspaceName: identity.workspaceName,
        keyOwnerName: identity.viewerName,
      };
    },

    async importIssues(projectId, request) {
      const client = await clientOf(projectId);
      const ids = request.issues.map(({ id }) => id);
      if (new Set(ids).size !== ids.length) throw new InvalidError('An issue is named twice.');
      const read = new Map(
        (await guarded(() => client.importIssues(ids))).map((issue) => [issue.id, issue]),
      );
      const given = new Map(request.issues.map(({ id, criteria }) => [id, criteria]));

      const skipped: LinearImportResult['skipped'] = [];
      const ready: {
        readonly issue: LinearImportIssue;
        readonly link: ExternalLinkValue;
        readonly criteria: string[];
        readonly why: string;
        readonly description: string;
        readonly title: string;
      }[] = [];
      const skip = (
        id: string,
        key: string | null,
        reason: LinearSkipReason,
        taskId: TaskId | null = null,
      ): void => {
        skipped.push({ id, key, reason, taskId });
      };
      for (const id of ids) {
        const issue = read.get(id);
        if (issue === undefined || issue.archived) {
          skip(id, issue?.key ?? null, LinearSkipReason.Gone);
          continue;
        }
        const link = linkOf(issue);
        if (link === null) {
          skip(id, issue.key, LinearSkipReason.Unusable);
          continue;
        }
        if (!OPEN_TYPES.includes(issue.status.type)) {
          skip(id, issue.key, LinearSkipReason.Closed);
          continue;
        }
        const held = getTaskByExternal(state.db, projectId, link);
        if (held !== null) {
          skip(id, issue.key, LinearSkipReason.AlreadyTask, held.id);
          continue;
        }
        const text = readIssueText(issue.description);
        // What the builder typed is a criterion like any other: a line that only names a process counts as none.
        const lines = given
          .get(id)
          ?.map(oneLineOf)
          .filter((line) => line !== '');
        const typed = lines?.filter((line) => !processOnly(line));
        const criteria = typed ?? [...text.criteria];
        if (criteria.length === 0) {
          const named = lines !== undefined && lines.length > 0;
          skip(id, issue.key, named ? LinearSkipReason.ProcessOnly : LinearSkipReason.NoCriteria);
          continue;
        }
        const { title, lead } = titleOf(issue);
        const description = clippedDescription(`${lead}${text.body}`, issue.key);
        // What `insertTask` would refuse is found here, so one issue that cannot become a task never fails the rest.
        const made = NewTaskInput.safeParse({
          title,
          why: text.why,
          description,
          acceptanceCriteria: criteria,
          external: link,
        });
        if (!made.success) {
          skip(id, issue.key, LinearSkipReason.Unusable);
          continue;
        }
        ready.push({ issue, link, criteria, why: text.why, description, title });
      }

      const areas = await inGroups(
        ready,
        (one) =>
          deps.areasFor(projectId, {
            title: one.title,
            description: one.description,
            acceptanceCriteria: one.criteria,
          }),
        () => [] as string[],
      );

      const byKey = new Map(
        ready.map((one, at) => [one.issue.key, { one, areas: areas[at] ?? [] }]),
      );
      const leftOutEdges: LinearImportResult['leftOutEdges'] = [];
      const waitsOutside: LinearImportResult['waitsOutside'] = [];
      // Blockers first: a dependency is written before what waits on it. An edge that would close a cycle is left out.
      const order: string[] = [];
      const mark = new Map<string, 'visiting' | 'done'>();
      const visit = (key: string): void => {
        mark.set(key, 'visiting');
        for (const blocker of byKey.get(key)?.one.issue.blockedBy ?? []) {
          if (!byKey.has(blocker)) continue;
          const seen = mark.get(blocker);
          if (seen === 'visiting') leftOutEdges.push({ key, blockedBy: blocker });
          else if (seen === undefined) visit(blocker);
        }
        mark.set(key, 'done');
        order.push(key);
      };
      for (const one of ready) if (!mark.has(one.issue.key)) visit(one.issue.key);
      const leftOut = new Set(leftOutEdges.map((edge) => `${edge.key}>${edge.blockedBy}`));

      const created = state.write((ctx) => {
        const project = getProject(ctx.tx, projectId);
        // A project with no column gets an Icebox, as a parked answer does, so a parked import always has one.
        const parking: { column: BoardColumnId | null } = { column: null };
        const parkingColumn = () => {
          if (!request.park) return null;
          parking.column ??=
            iceboxColumnId(ctx.tx, projectId) ??
            insertBoardColumn(ctx, projectId, { name: DEFAULT_BOARD_COLUMN }).id;
          return parking.column;
        };
        const made = new Map<string, TaskId>();
        const result: LinearImportResult['created'] = [];
        for (const key of order) {
          const entry = byKey.get(key);
          if (entry === undefined) continue;
          const { one } = entry;
          // The read above was a while ago: a task made since, by another import or by hand, keeps its issue.
          const held = getTaskByExternal(ctx.tx, projectId, one.link);
          if (held !== null) {
            skip(one.issue.id, key, LinearSkipReason.AlreadyTask, held.id);
            continue;
          }
          const dependsOn = new Set<TaskId>();
          for (const blocker of one.issue.blockedBy) {
            if (leftOut.has(`${key}>${blocker}`)) continue;
            const inThisImport = made.get(blocker);
            if (inThisImport !== undefined) {
              dependsOn.add(inThisImport);
              continue;
            }
            const there = getTaskByExternal(ctx.tx, projectId, {
              kind: ExternalKind.Linear,
              id: blocker,
            });
            // A blocker that is a task here and already finished waits on nothing, so it is not named.
            if (there === null) waitsOutside.push({ key, blockedBy: blocker });
            else if (there.status === TaskStatus.Open) dependsOn.add(there.id);
          }
          const areaNames =
            entry.areas.length > 0
              ? entry.areas
              : [(project.areas.find((a) => a.catchAll === true) ?? project.areas[0])?.name ?? ''];
          const task = insertTask(
            ctx,
            projectId,
            {
              title: one.title,
              why: one.why,
              description: one.description,
              acceptanceCriteria: one.criteria,
              areas: areaNames,
              dependsOn: [...dependsOn],
              external: one.link,
            },
            proposePlacement(project, { areas: areaNames, kinds: [] }),
            undefined,
            parkingColumn(),
          );
          made.set(key, task.id);
          result.push({ taskId: task.id, key, title: task.title });
        }
        return { result, column: parking.column };
      });
      if (!request.park && created.result.length > 0) deps.requestTick?.();
      const parkedName =
        created.column === null ? null : getBoardColumn(state.db, created.column).name;
      return { created: created.result, skipped, leftOutEdges, waitsOutside, parkedIn: parkedName };
    },

    undo(projectId, taskIds) {
      getProject(state.db, projectId);
      return state.write((ctx) => {
        const kept: LinearImportUndoResult['kept'] = [];
        const wanted = new Set(taskIds);
        const known = new Map(
          getTasks(ctx.tx, [...wanted]).map((task) => [task.id, task] as const),
        );
        const removable = new Set<TaskId>();
        for (const id of wanted) {
          const task = known.get(id);
          if (task === undefined || task.projectId !== projectId || task.status !== TaskStatus.Open)
            kept.push({ taskId: id, reason: 'not_open' });
          else if (task.workstreamId !== null) kept.push({ taskId: id, reason: 'started' });
          else removable.add(id);
        }
        // A task that open tasks outside the undo wait on stays, and so does what it depends on in turn.
        for (let changed = true; changed;) {
          changed = false;
          const waits = openWaitsOn(ctx.tx, [...removable]);
          for (const id of removable) {
            if (!waits.some((w) => w.dependsOnId === id && !removable.has(w.taskId))) continue;
            removable.delete(id);
            kept.push({ taskId: id, reason: 'waited_on' });
            changed = true;
          }
        }
        const removed: TaskId[] = [];
        // Dependents go before what they wait on.
        const pending = new Set(removable);
        while (pending.size > 0) {
          const next = [...pending].find(
            (id) => ![...pending].some((other) => known.get(other)?.dependsOn.includes(id)),
          );
          const id = next ?? [...pending][0];
          if (id === undefined) break;
          pending.delete(id);
          cancelNeverStartedTask(ctx, id);
          removed.push(id);
        }
        return { removed, kept };
      });
    },

    async readForPlan(projectId, issueIds) {
      const client = await clientOf(projectId);
      const read = (await guarded(() => client.importIssues([...issueIds]))).filter(
        (issue) => !issue.archived,
      );
      const issues = read.filter((issue) => OPEN_TYPES.includes(issue.status.type));
      if (issues.length === 0)
        throw new ConflictError(
          'None of the chosen issues is open in Linear any more. Refresh the list and choose again.',
        );
      const closed = read.filter((issue) => !OPEN_TYPES.includes(issue.status.type));
      const text = planText(
        issues.map((issue) => ({
          key: issue.key,
          title: issue.title,
          id: issue.id,
          url: issue.url,
          status: issue.status.name,
          project: issue.project?.name ?? null,
          milestone: issue.milestone?.name ?? null,
          blockedBy: issue.blockedBy,
          body: readIssueText(issue.description).body,
        })),
      );
      return {
        count: issues.length,
        text:
          closed.length === 0
            ? text
            : `${text}\n\n[Left out, closed in Linear: ${closed.map((issue) => issue.key).join(', ')}.]`,
      };
    },
  };
}
