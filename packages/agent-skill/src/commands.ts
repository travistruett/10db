import { basename, resolve } from 'node:path';
import {
  ATTACHMENT_MAX_BYTES,
  BatchId,
  ExportResultDto,
  KnowledgeItemKind,
  listReachSearch,
  Rigor,
  TaskId,
  WorkstreamDto,
  WorkstreamId,
  type ListReach,
} from '@10db/contracts';
import { z } from 'zod';
import {
  AccountView,
  ActedOn,
  ReleasedOn,
  AttachedView,
  Adopted,
  BoardColumnView,
  HeldView,
  Imported,
  JoinedBatches,
  KindView,
  ProjectView,
  RunNextView,
  SavedHazards,
  SavedQuarantine,
  StartedView,
  TaskOwnerView,
  TaskView,
} from './api-views';
import { call, read } from './checked-call';
import { actionCommand, actionsCommand } from './actions-command';
import { areasCommand } from './areas-command';
import { checkArguments, isOption } from './command-arguments';
import { usageOf, type CommandName } from './command-specs';
import { FileBody, type Api, type Exchange } from './connection';
import { contextArguments, requireOneProject, strictProjects } from './context-target';
import { inboxCommand, inboxItemCommand, taskCommand } from './detail-commands';
import { doCommand } from './do-command';
import { TendbError, UnknownCommandError } from './errors';
import { evalRunCommand, evalRunsCommand } from './eval-run-command';
import { evalsCommand } from './evals-command';
import { goalsCommand, openGoalsOf } from './goals-command';
import { mergeHazards } from './hazards';
import { parkedOf } from './parked';
import {
  KnowledgeItemView,
  KnowledgeListView,
  kindOfId,
  knowledgeBody,
  knowledgeLine,
  knowledgeListPath,
  placeLabel,
  summaryOf,
} from './knowledge-commands';
import { linkedCommand } from './linked-command';
import { batchCommand, overviewCommand } from './overview-commands';
import { pagesCommand } from './pages-command';
import { picturesCommand } from './pictures-command';
import { printProjectApp } from './project-app-command';
import { onlyProjectByRef } from './project-ref';
import { readJson } from './read-json';
import {
  batchesCommand,
  retryCommand,
  statusCommand,
  workstreamCommand,
  workstreamsCommand,
} from './runs-commands';
import { reportCommand } from './report-command';
import { send, sentUnread } from './sent-action';
import {
  authoringPromptWarnings,
  deferredCriterionWarnings,
  draftProblems,
  patchProblems,
  stringsOf,
  withKindObjects,
} from './task-checks';
import { tasksCommand } from './tasks-command';

export interface CommandDeps {
  api: Api;
  /** One call with its answer as it came, for an answer that may be no JSON. */
  exchange: Exchange;
  /** The JSON text that comes beside the command line: standard input, or a tool call's `input`. */
  readInput(): string;
  /** Called with what is about to change something, a file `--out` writes included; throws where only reads may run. */
  beforeChange?(name: string): void;
  out(line: string): void;
  cwd: string;
  /** Runs git; the output, or null when git fails. */
  git(args: readonly string[], cwd: string): string | null;
  /** Reads a text file; throws when it can't. */
  readFile(path: string): string;
  /** Resolves symlinks; throws when the path doesn't exist. */
  realpath(path: string): string;
  /** A regular file's size in bytes; throws, saying why, for anything else. */
  fileSize(path: string): number;
  /** Writes a file at a path that has none; throws when it can't. */
  writeNew(path: string, bytes: Uint8Array): void;
}

const DELIVERY_LABELS: Record<string, string> = {
  pull_request: 'Open a Pull Request',
  local: 'Commit Directly',
};

type Command = (args: readonly string[], deps: CommandDeps) => Promise<void>;

const CHECK_CONTEXT = 'run context (or look at the Board and Inbox)';
const CHECK_INBOX = 'run inbox (or look at the Inbox)';
const CHECK_BOARD = 'look at the Board';
const CHECK_KNOWLEDGE = 'run knowledge';

const projectsOf = (deps: CommandDeps) => read(deps, '/projects', z.array(ProjectView));
/**
 * The project's open tasks and its newest finished ones, plus the tasks `reach` names: a task finished long
 * ago is in no default list.
 */
const tasksOf = (deps: CommandDeps, projectId: string, reach?: ListReach) =>
  read(deps, `/projects/${projectId}/tasks${listReachSearch(reach)}`, z.array(TaskView));

/** The task IDs a draft's `dependsOn` names, as far as they are task IDs. */
function dependsOnOf(draft: unknown): TaskId[] {
  return stringsOf(draft, 'dependsOn').flatMap((id) => {
    const parsed = TaskId.safeParse(id);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The task and its project, read by the task's ID; null when no task has it. */
async function findTask(
  deps: CommandDeps,
  id: string,
): Promise<{ projectId: string; task: TaskOwnerView } | null> {
  try {
    const task = await read(deps, `/tasks/${id}`, TaskOwnerView);
    return { projectId: task.projectId, task };
  } catch (error) {
    if (error instanceof TendbError && error.status === 404) return null;
    throw error;
  }
}

const kindsOf = (deps: CommandDeps) => read(deps, '/kinds', z.array(KindView));
const accountsOf = (deps: CommandDeps) => read(deps, '/accounts', z.array(AccountView));

/** The version the daemon ships and its build; either is null when the daemon has none to say. */
async function skillInfo(
  deps: CommandDeps,
): Promise<{ skillVersion: string | null; appVersion: string | null }> {
  const info = await read(
    deps,
    '/agent-skill',
    z.object({ version: z.string().nullable(), appCommit: z.string().nullable() }),
  );
  return { skillVersion: info.version, appVersion: info.appCommit };
}

function print(deps: CommandDeps, value: unknown): void {
  deps.out(JSON.stringify(value, null, 2));
}

/** The main checkout of the git repo holding `dir`, so a worktree resolves to its project. */
function repoRoot(deps: CommandDeps, dir: string): string | null {
  const common = deps.git(['rev-parse', '--path-format=absolute', '--git-common-dir'], dir)?.trim();
  if (!common) return null;
  try {
    return deps.realpath(common.endsWith('/.git') ? common.slice(0, -'/.git'.length) : common);
  } catch {
    return null;
  }
}

function realOrSelf(deps: CommandDeps, path: string): string {
  try {
    return deps.realpath(path);
  } catch {
    return path;
  }
}

const within = (dir: string, root: string): boolean => dir === root || dir.startsWith(`${root}/`);

export function taskId(id: string | undefined, usage: string): string {
  if (!id) throw new TendbError(`usage: ${usage}`);
  if (!TaskId.safeParse(id).success) {
    throw new TendbError(`${id} isn't a task id (tsk_…). Run context to list open tasks.`);
  }
  return id;
}

function batchId(id: string | undefined, usage: string): string {
  if (!id || !BatchId.safeParse(id).success) throw new TendbError(`usage: ${usage} (bat_…)`);
  return id;
}

export function workstreamId(id: string | undefined, usage: string): string {
  if (!id || !WorkstreamId.safeParse(id).success) throw new TendbError(`usage: ${usage} (ws_…)`);
  return id;
}

/** The `--dry-run` flag and the other arguments. */
function withDryRun(args: readonly string[]): { dryRun: boolean; rest: string[] } {
  return { dryRun: args.includes('--dry-run'), rest: args.filter((a) => a !== '--dry-run') };
}

/** The paths each `--attach <path>` names, in order, and the other arguments. */
function withAttachments(args: readonly string[]): { attach: string[]; rest: string[] } {
  const attach: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg !== '--attach') {
      rest.push(arg);
      continue;
    }
    const path = args[i + 1];
    if (path === undefined || path.startsWith('--'))
      throw new TendbError('--attach takes the path of a file');
    attach.push(path);
    i += 1;
  }
  return { attach, rest };
}

interface FileToAttach {
  readonly path: string;
  readonly name: string;
}

/** The files to attach, each a regular file within the limit; throws naming every one that isn't. */
function checkAttachments(deps: CommandDeps, paths: readonly string[]): FileToAttach[] {
  const problems: string[] = [];
  const files = paths.flatMap((given) => {
    const path = resolve(deps.cwd, given);
    let size: number;
    try {
      size = deps.fileSize(path);
    } catch (e) {
      problems.push(`${given}: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
    if (size === 0) problems.push(`${given} is empty`);
    else if (size > ATTACHMENT_MAX_BYTES)
      problems.push(
        `${given} is over the limit of ${String(ATTACHMENT_MAX_BYTES / 1024 / 1024)} MB`,
      );
    else return [{ path, name: basename(path) }];
    return [];
  });
  if (problems.length > 0)
    throw new TendbError(`These files can't be attached:\n- ${problems.join('\n- ')}`);
  return files;
}

/** Sends each file to the task, printing what was kept and each refusal; throws when any was refused. */
async function attachFiles(
  deps: CommandDeps,
  taskId: string,
  files: readonly FileToAttach[],
): Promise<void> {
  let refused = 0;
  for (const file of files) {
    try {
      const kept = await send(
        deps,
        'POST',
        `/tasks/${taskId}/attachments?name=${encodeURIComponent(file.name)}`,
        AttachedView,
        new FileBody(file.path),
      );
      if (kept === undefined) {
        await sentUnread(deps, `attach ${file.name} to ${taskId}`, CHECK_BOARD);
        continue;
      }
      deps.out(`Attached ${kept.name} (${String(kept.size)} bytes): ${kept.description}`);
    } catch (e) {
      // A refused file (400, or 413 past the limit) is told and the rest still go; anything else stops.
      if (!(e instanceof TendbError) || (e.status !== 400 && e.status !== 413)) throw e;
      refused += 1;
      deps.out(`Refused ${file.name}: ${e.message}`);
    }
  }
  if (refused > 0)
    throw new TendbError(
      `${String(refused)} of ${String(files.length)} files were not attached; nothing was kept of them.`,
    );
}

async function projectById(deps: CommandDeps, id: string): Promise<ProjectView> {
  const found = (await projectsOf(deps)).find((p) => p.id === id);
  if (!found) throw new TendbError(`No project ${id}. Run context to list them.`);
  return found;
}

const context: Command = async (args, deps) => {
  const { dir, requireMatch } = contextArguments(args);
  const cwd = realOrSelf(deps, resolve(deps.cwd, dir ?? deps.cwd));
  const root = repoRoot(deps, cwd);
  const projects = requireMatch ? await strictProjects(deps) : await projectsOf(deps);
  const matching = projects.filter((p) => {
    const repo = realOrSelf(deps, p.repoPath);
    return repo === root || within(cwd, repo);
  });
  // Before anything of a project is read: a strict refusal asks for the project list alone.
  if (requireMatch) requireOneProject(deps, cwd, matching);
  const kinds = await kindsOf(deps);
  const info = await skillInfo(deps);
  const shown = matching.length > 0 ? matching : projects;
  print(deps, {
    cwd,
    repo: root,
    matched: matching.length,
    projects: await Promise.all(
      shown.map(async (p) => ({
        id: p.id,
        name: p.name,
        repoPath: p.repoPath,
        areas: p.areas,
        defaultRigor: p.defaultRigor,
        openGoals: await openGoalsOf(deps, p.id),
        openTasks: (await tasksOf(deps, p.id))
          .filter((t) => t.status === 'open')
          .map((t) => ({
            id: t.id,
            title: t.title,
            boardStatus: t.boardStatus,
            parked: parkedOf(t),
            dependsOn: t.dependsOn,
            rigor: t.rigor,
            effectiveRigor: t.effectiveRigor,
            kinds: t.kinds.map((k) => k.key),
          })),
      })),
    ),
    rigors: Object.values(Rigor),
    kinds: kinds.map((k) => ({
      key: k.key,
      label: k.label,
      description: k.description,
      minimumRigor: k.minimumRigor,
    })),
    ...info,
  });
};

/** The Settings label of a project's "When checks pass" choice, which applies only under pull requests. */
function landingLabel(p: ProjectView): string {
  switch (p.landing) {
    case 'merge':
      return `Merge Into ${p.baseBranch}`;
    case 'branch':
      return `Merge Into ${p.landingBranch ?? 'a branch'}`;
    case 'hold':
      return 'Hold for My Review';
    default:
      return p.landing;
  }
}

/** A project's settings as the builder sees them in Settings, for verifying a setup. Reads only. */
const projectSettings: Command = async (args, deps) => {
  if (args.includes('--app')) return printProjectApp(args, deps);
  // A read's line is not checked for it: a mistyped `--app` must not print the settings instead.
  const [ref, ...extra] = args;
  if (!ref || isOption(ref) || extra.length > 0) {
    throw new TendbError(`usage: ${usageOf('project')}`);
  }
  const p = await onlyProjectByRef(deps, ref);
  const accounts = await accountsOf(deps);
  const account = (id: string | null) => {
    if (id === null) return null;
    const a = accounts.find((x) => x.id === id);
    return a ? { id: a.id, label: a.label, kind: a.kind } : { id, label: '(no such account)' };
  };
  const info = await skillInfo(deps);
  print(deps, {
    id: p.id,
    name: p.name,
    repoPath: p.repoPath,
    gate: {
      command: p.gateCommand,
      changedCheck: p.changedCheckCommand,
      precheck: p.precheckCommand,
    },
    delivery: { mode: p.delivery, label: DELIVERY_LABELS[p.delivery] ?? p.delivery },
    baseBranch: p.baseBranch,
    landing: {
      mode: p.landing,
      label: landingLabel(p),
      branch: p.landingBranch,
      prTitlePrefix: p.prTitlePrefix,
    },
    ...(p.delivery === 'pull_request'
      ? {}
      : {
          note: 'Settings shows the base branch and landing only under "Open a Pull Request"; these are the stored values.',
        }),
    account: account(p.accountId),
    fallbackAccount: account(p.fallbackAccountId),
    defaultRigor: p.defaultRigor,
    flakeQuarantineAfter: p.flakeQuarantineAfter,
    maxLanes: p.maxLanes,
    workspaceMode: p.workspaceMode,
    sandbox: { loopback: p.sandboxLoopback, docker: p.sandboxDocker },
    areas: p.areas,
    hazards: p.hazards,
    ...info,
  });
};

const CREATE_USAGE = usageOf('create');
const EDIT_USAGE = usageOf('edit');

const create: Command = async (args, deps) => {
  const { attach, rest: flags } = withAttachments(args);
  const {
    dryRun,
    rest: [id, file],
  } = withDryRun(flags);
  if (!id || !file) throw new TendbError(`usage: ${CREATE_USAGE}`);
  const files = checkAttachments(deps, attach);
  const draft = readJson(deps, file);
  const p = await projectById(deps, id);
  const found = draftProblems(
    draft,
    p,
    await tasksOf(deps, id, { taskIds: dependsOnOf(draft) }),
    await kindsOf(deps),
  );
  if (found.length > 0) {
    throw new TendbError(`The draft doesn't fit 10db's New Task rules:\n- ${found.join('\n- ')}`);
  }
  for (const warning of deferredCriterionWarnings(draft)) deps.out(`Warning: ${warning}`);
  for (const warning of authoringPromptWarnings(p)) deps.out(`Warning: ${warning}`);
  if (dryRun) {
    deps.out(`DRY RUN: valid for project ${p.name}; would POST /projects/${id}/tasks with:`);
    print(deps, draft);
    for (const f of files) deps.out(`DRY RUN: would attach ${f.path}`);
    return;
  }
  const task = await send(deps, 'POST', `/projects/${id}/tasks`, ActedOn, withKindObjects(draft));
  if (task === undefined) {
    await sentUnread(deps, `create in ${p.name}`, CHECK_CONTEXT);
    if (files.length > 0) deps.out("Nothing was attached: the new task's id wasn't in the answer.");
    return;
  }
  deps.out(`Created ${task.id} "${task.title}" in ${p.name} (${task.boardStatus ?? ''}).`);
  await attachFiles(deps, task.id, files);
};

const edit: Command = async (args, deps) => {
  const { attach, rest: flags } = withAttachments(args);
  const {
    dryRun,
    rest: [raw, file],
  } = withDryRun(flags);
  const id = taskId(raw, EDIT_USAGE);
  // A patch is optional when the edit only attaches files.
  if (!file && attach.length === 0) throw new TendbError(`usage: ${EDIT_USAGE}`);
  const files = checkAttachments(deps, attach);
  // Undefined means no patch file: a file holding `null` is a patch, and refused.
  const patch = file ? readJson(deps, file) : undefined;
  if (patch !== undefined) {
    if (typeof patch === 'object' && patch !== null && Object.keys(patch).length === 0) {
      throw new TendbError('The patch changes nothing: give at least one field.');
    }
    const found = patchProblems(patch, await kindsOf(deps));
    if (found.length > 0)
      throw new TendbError(`The patch doesn't fit 10db's rules:\n- ${found.join('\n- ')}`);
  }
  if (dryRun) {
    if (patch !== undefined) {
      deps.out(`DRY RUN: would PATCH /tasks/${id} with:`);
      print(deps, patch);
    }
    for (const f of files) deps.out(`DRY RUN: would attach ${f.path}`);
    return;
  }
  if (patch !== undefined) {
    const task = await send(deps, 'PATCH', `/tasks/${id}`, ActedOn, withKindObjects(patch));
    if (task === undefined) await sentUnread(deps, `edit ${id}`, CHECK_CONTEXT);
    else deps.out(`Updated ${task.id} "${task.title}" (${task.boardStatus ?? ''}).`);
  }
  await attachFiles(deps, id, files);
};

const RELEASE_FLAG = '--release-dependents';

/** The body of a close or remove: `--release-dependents` asks to release the tasks waiting on it. */
function releaseBody(
  flags: readonly string[],
  usage: string,
): { releaseDependents: true } | undefined {
  const unknown = flags.filter((f) => f !== RELEASE_FLAG);
  if (unknown.length > 0) throw new TendbError(`usage: ${usage}`);
  return flags.length > 0 ? { releaseDependents: true } : undefined;
}

function printReleased(
  deps: CommandDeps,
  released: readonly { id: string; title: string }[],
): void {
  for (const r of released)
    deps.out(`Released ${r.id} "${r.title}": it no longer waits on this task.`);
}

const REMOVE_USAGE = usageOf('remove');
const remove: Command = async ([raw, ...flags], deps) => {
  const id = taskId(raw, REMOVE_USAGE);
  const body = releaseBody(flags, REMOVE_USAGE);
  const task = await send(deps, 'POST', `/tasks/${id}/remove`, ReleasedOn, body);
  if (task === undefined) return sentUnread(deps, `remove ${id}`, CHECK_CONTEXT);
  deps.out(`Removed ${task.id} "${task.title}".`);
  printReleased(deps, task.released);
};

const start: Command = async ([raw, ...flags], deps) => {
  const id = taskId(raw, usageOf('start'));
  const body = flags.includes('--fresh') ? { fresh: true } : undefined;
  const started = await send(deps, 'POST', `/tasks/${id}/start`, StartedView, body);
  if (started === undefined) return sentUnread(deps, `start ${id}`, CHECK_CONTEXT);
  // A workstream answers for a direct start; a batch for a pull-request start, whose branch is cut after.
  const kind = started?.id.startsWith('bat_') ? 'batch' : 'workstream';
  deps.out(
    `Started ${id} as ${kind} ${started?.id ?? ''}. A refusal after this shows on the Board and in the Inbox.`,
  );
};

const move: Command = async ([raw, column], deps) => {
  const id = taskId(raw, usageOf('move'));
  if (!column) throw new TendbError(`usage: ${usageOf('move')}`);
  let to: string | null = null;
  if (column !== 'state') {
    const located = await findTask(deps, id);
    if (!located) throw new TendbError(`No open task ${id}. Run context to list them.`);
    const columns = await read(
      deps,
      `/projects/${located.projectId}/board-columns`,
      z.array(BoardColumnView),
    );
    const found = columns.find((c) => c.name.toLowerCase() === column.toLowerCase());
    if (!found) {
      throw new TendbError(
        `No column "${column}". Columns: ${columns.map((c) => c.name).join(', ')}, or state`,
      );
    }
    to = found.id;
  }
  const task = await send(deps, 'POST', `/tasks/${id}/move`, ActedOn, {
    to,
    after: null,
    before: null,
  });
  if (task === undefined) return sentUnread(deps, `move ${id} to ${column}`, CHECK_CONTEXT);
  deps.out(
    `Moved ${task.id} "${task.title}" to ${column === 'state' ? 'its state column' : column}.`,
  );
};

const answer: Command = async ([id, choice, ...note], deps) => {
  if (!id || !choice) throw new TendbError(`usage: ${usageOf('answer')}`);
  const body = note.length > 0 ? { choice, note: note.join(' ') } : { choice };
  const item = await send(deps, 'POST', `/inbox/${id}/answer`, ActedOn, body);
  if (item === undefined) return sentUnread(deps, `answer ${id} with ${choice}`, CHECK_INBOX);
  deps.out(`Answered ${item.id} "${item.title.slice(0, 80)}" with ${choice}.`);
};

const ship: Command = async ([raw], deps) => {
  const id = batchId(raw, usageOf('ship'));
  const batch = await send(deps, 'POST', `/batches/${id}/ship`, ActedOn);
  if (batch === undefined) return sentUnread(deps, `ship ${id}`, CHECK_BOARD);
  deps.out(`Shipping ${batch.id} "${batch.title}" (${batch.state ?? ''}).`);
};

const abandon: Command = async ([raw], deps) => {
  const id = batchId(raw, usageOf('abandon'));
  const batch = await send(deps, 'POST', `/batches/${id}/abandon`, ActedOn);
  if (batch === undefined) return sentUnread(deps, `abandon ${id}`, CHECK_BOARD);
  deps.out(`Abandoned ${batch.id} "${batch.title}" (${batch.state ?? ''}).`);
};

const CLOSE_USAGE = usageOf('close');
const close: Command = async ([raw, ...flags], deps) => {
  const id = taskId(raw, CLOSE_USAGE);
  const body = releaseBody(flags, CLOSE_USAGE);
  const task = await send(deps, 'POST', `/tasks/${id}/close`, ReleasedOn, body);
  if (task === undefined) return sentUnread(deps, `close ${id}`, CHECK_CONTEXT);
  deps.out(`Closed ${task.id} "${task.title}" (${task.status ?? ''}).`);
  printReleased(deps, task.released);
};

/** Marks an open task done by a pull request that merged outside 10db; the daemon checks the merge. */
const markDone: Command = async ([raw, prUrl], deps) => {
  const usage = usageOf('done');
  const id = taskId(raw, usage);
  if (!prUrl) throw new TendbError(`usage: ${usage}`);
  const task = await send(deps, 'POST', `/tasks/${id}/done`, ActedOn, { prUrl });
  if (task === undefined) return sentUnread(deps, `mark ${id} done`, CHECK_CONTEXT);
  deps.out(`Marked ${task.id} "${task.title}" done by ${prUrl} (${task.status ?? ''}).`);
};

/** Stops a queued or running run, as the window's Cancel does. */
const cancel: Command = async ([raw], deps) => {
  const id = workstreamId(raw, usageOf('cancel'));
  const run = await send(deps, 'POST', `/workstreams/${id}/cancel`, WorkstreamDto);
  if (run === undefined) return sentUnread(deps, `cancel ${id}`, CHECK_BOARD);
  deps.out(`Cancelled ${run.id} for ${run.taskId} "${run.taskTitle}" (${run.state}).`);
};

const joinBatch: Command = async ([rawTask, rawBatch], deps) => {
  const id = taskId(rawTask, usageOf('join'));
  const batch = batchId(rawBatch, usageOf('join'));
  const located = await findTask(deps, id);
  if (!located) throw new TendbError(`No project has task ${id}.`);
  const batches = await send(
    deps,
    'POST',
    `/projects/${located.projectId}/batches`,
    JoinedBatches,
    {
      title: located.task.title,
      taskIds: [id],
      batchId: batch,
    },
  );
  if (batches === undefined) return sentUnread(deps, `join ${id} to ${batch}`, CHECK_CONTEXT);
  // The daemon answers before it checks the join, so the answer can't say it was refused.
  deps.out(
    `Asked to start ${id} in ${batches.map((b) => `${b.id} (${b.state})`).join(', ')}. Not started yet: a refusal after this shows on the Board and in the Inbox.`,
  );
};

const runNext: Command = async ([raw], deps) => {
  const id = taskId(raw, usageOf('next'));
  const result = await send(deps, 'POST', `/tasks/${id}/run-next`, RunNextView);
  if (result === undefined) return sentUnread(deps, `next ${id}`, CHECK_CONTEXT);
  const waiting = result?.waitingOn?.length ?? 0;
  const waits = waiting > 0 ? ` It waits on ${String(waiting)} unfinished task(s) first.` : '';
  deps.out(`Put ${id} first in line.${waits}`);
};

const hold: Command = async ([raw], deps) => {
  const id = taskId(raw, usageOf('hold'));
  const workstream = await send(deps, 'POST', `/tasks/${id}/hold`, HeldView);
  if (workstream === undefined) return sentUnread(deps, `hold ${id}`, CHECK_CONTEXT);
  deps.out(`Held ${id} (${workstream.state}).`);
};

/** Lists a project's decisions and principles, the builder's own (All Projects) included. Reads only. */
const knowledge: Command = async ([projectId, ...flags], deps) => {
  if (!projectId) throw new TendbError(`usage: ${usageOf('knowledge')}`);
  const list = await read(deps, knowledgeListPath(projectId, flags), KnowledgeListView);
  if (list.search.message) deps.out(list.search.message);
  for (const item of list.items) deps.out(knowledgeLine(item));
  deps.out(
    `Showing ${String(list.items.length)} of ${String(list.total)} (page ${String(list.page)}, ${String(list.pageSize)} a page).`,
  );
};

/** Records a decision or a principle; the same command shape for both, `kind` naming the route. */
function record(kind: KnowledgeItemKind): Command {
  const usage = `usage: ${usageOf(kind)}`;
  return async (args, deps) => {
    const {
      dryRun,
      rest: [projectId, file],
    } = withDryRun(args);
    if (!projectId || !file) throw new TendbError(usage);
    const body = knowledgeBody('write', kind, readJson(deps, file), deps.cwd, dryRun);
    const p = await projectById(deps, projectId);
    const path = `/projects/${projectId}/${kind}s`;
    if (dryRun) {
      const result = await call(deps, 'POST', path, z.unknown(), body);
      deps.out(`DRY RUN: valid for ${p.name}; would POST ${path}, which answers:`);
      print(deps, result);
      return;
    }
    const item = await send(deps, 'POST', path, KnowledgeItemView, body);
    if (item === undefined) return sentUnread(deps, `${kind} for ${p.name}`, CHECK_KNOWLEDGE);
    deps.out(`Recorded ${kind} ${item.id} (${placeLabel(item)}): ${summaryOf(item)}`);
    if (item.supersedesId) deps.out(`It replaced ${item.supersedesId}, now superseded.`);
  };
}

/** Replaces a current decision or principle with a changed copy; the id's prefix says which route. */
const supersede: Command = async (args, deps) => {
  const {
    dryRun,
    rest: [id, file],
  } = withDryRun(args);
  const usage = `usage: ${usageOf('supersede')}`;
  if (!id || !file) throw new TendbError(usage);
  const kind = kindOfId(id);
  if (!kind) {
    throw new TendbError(`${id} isn't a decision or principle id (dec_… or pri_…). ${usage}`);
  }
  const body = knowledgeBody('edit', kind, readJson(deps, file), deps.cwd, dryRun);
  const path = `/${kind}s/${id}/supersede`;
  if (dryRun) {
    const result = await call(deps, 'POST', path, z.unknown(), body);
    deps.out(`DRY RUN: valid; would POST ${path}, which answers:`);
    print(deps, result);
    return;
  }
  const item = await send(deps, 'POST', path, KnowledgeItemView, body);
  if (item === undefined) return sentUnread(deps, `supersede ${id}`, CHECK_KNOWLEDGE);
  deps.out(`Superseded ${id} with ${item.id} (${placeLabel(item)}, ${kind}).`);
};

const goal: Command = async (args, deps) => {
  const {
    dryRun,
    rest: [id, file],
  } = withDryRun(args);
  if (!id || !file) throw new TendbError(`usage: ${usageOf('goal')}`);
  let text: string;
  try {
    text = deps.readFile(file);
  } catch (e) {
    throw new TendbError(`Couldn't read ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const p = await projectById(deps, id);
  if (dryRun) {
    const result = await call(deps, 'POST', `/projects/${id}/goals/adopt`, z.unknown(), {
      text,
      dryRun,
    });
    deps.out(`DRY RUN: the brief is valid for project ${p.name}; adopting it would write:`);
    print(deps, result);
    return;
  }
  const result = await send(deps, 'POST', `/projects/${id}/goals/adopt`, Adopted, {
    text,
    dryRun,
  });
  if (result === undefined) return sentUnread(deps, `goal for ${p.name}`, 'run goals');
  deps.out(`Adopted goal ${result.id} "${result.title}" in ${p.name}.`);
  print(deps, result);
};

const planImport: Command = async (args, deps) => {
  const {
    dryRun,
    rest: [id, file],
  } = withDryRun(args);
  if (!id || !file) throw new TendbError(`usage: ${usageOf('plan-import')}`);
  let bundlePath: string;
  try {
    bundlePath = deps.realpath(file);
  } catch (e) {
    throw new TendbError(`Couldn't find ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const p = await projectById(deps, id);
  if (dryRun) {
    const result = await call(deps, 'POST', `/projects/${id}/plans/import`, z.unknown(), {
      bundlePath,
      dryRun,
    });
    deps.out(`DRY RUN: the bundle is valid for project ${p.name}; importing it would write:`);
    print(deps, result);
    return;
  }
  const result = await send(deps, 'POST', `/projects/${id}/plans/import`, Imported, {
    bundlePath,
    dryRun,
  });
  if (result === undefined) return sentUnread(deps, `plan-import for ${p.name}`, CHECK_BOARD);
  deps.out(
    `${result.created ? 'Imported a new Plan' : 'Re-imported Plan'} ${result.shapeId} into ${p.name}.`,
  );
  print(deps, result);
};

/** Prints a project's hazards, or adds to them (add-only; see `mergeHazards`). */
const hazards: Command = async (args, deps) => {
  const {
    dryRun,
    rest: [id, file],
  } = withDryRun(args);
  if (!id) throw new TendbError(`usage: ${usageOf('hazards')}`);
  const p = await projectById(deps, id);
  if (!file) {
    print(deps, p.hazards);
    return;
  }
  const tracked = deps.git(['ls-files', '-z'], p.repoPath);
  const { merged, report } = mergeHazards(
    p,
    readJson(deps, file),
    tracked === null ? null : tracked.split('\0').filter(Boolean),
  );
  if (report.length === 0) {
    deps.out(`Nothing to add: ${p.name}'s hazards already hold every entry.`);
    return;
  }
  deps.out(
    `${dryRun ? 'DRY RUN: would add' : 'Adding'} to ${p.name}'s hazards:\n${report.join('\n')}`,
  );
  if (dryRun) return;
  const saved = await send(deps, 'PATCH', `/projects/${id}`, SavedHazards, { hazards: merged });
  if (saved === undefined) return sentUnread(deps, `hazards for ${p.name}`, `run hazards ${id}`);
  deps.out(`Saved. ${p.name} now has ${String(saved.hazards.length)} hazards.`);
};

/** Writes 10db's data to one file in a folder, and says what the file does not carry. */
const exportData: Command = async (args, deps) => {
  const [dir] = args;
  if (!dir) throw new TendbError(`usage: ${usageOf('export')}`);
  const to = resolve(deps.cwd, dir);
  const exported = await send(deps, 'POST', '/settings/export', ExportResultDto, { dir: to });
  if (exported === undefined) return sentUnread(deps, `export to ${to}`, 'look in that folder');
  const { file, leftOut } = exported;
  deps.out(`Exported 10db's data to ${file}`);
  deps.out(`It does not carry:\n${leftOut.map((left) => `- ${left}`).join('\n')}`);
};

/** Sets how many flakes set a vitest file aside in 10db's own checks, or turns that off. */
const quarantine: Command = async (args, deps) => {
  const [id, value] = args;
  const after = value === 'off' ? null : Number(value);
  if (!id || (after !== null && !(Number.isInteger(after) && after >= 2 && after <= 20)))
    throw new TendbError(`usage: ${usageOf('quarantine')}`);
  const p = await projectById(deps, id);
  const saved = await send(deps, 'PATCH', `/projects/${p.id}`, SavedQuarantine, {
    flakeQuarantineAfter: after,
  });
  if (saved === undefined)
    return sentUnread(deps, `quarantine for ${p.name}`, `run project ${p.id}`);
  deps.out(
    saved.flakeQuarantineAfter === null
      ? `${p.name}: no test file is set aside.`
      : `${p.name}: a vitest file is set aside after ${String(saved.flakeQuarantineAfter)} flakes while its fix task is open.`,
  );
};

const COMMANDS: Record<CommandName, Command> = {
  context,
  project: projectSettings,
  areas: areasCommand,
  pictures: picturesCommand,
  pages: pagesCommand,
  create,
  goal,
  'plan-import': planImport,
  knowledge,
  decision: record(KnowledgeItemKind.Decision),
  principle: record(KnowledgeItemKind.Principle),
  supersede,
  edit,
  remove,
  start,
  move,
  task: taskCommand,
  tasks: tasksCommand,
  linked: linkedCommand,
  inbox: inboxCommand,
  'inbox-item': inboxItemCommand,
  answer,
  ship,
  abandon,
  close,
  done: markDone,
  cancel,
  join: joinBatch,
  next: runNext,
  hold,
  hazards,
  quarantine,
  evals: evalsCommand,
  'eval-run': evalRunCommand,
  'eval-runs': evalRunsCommand,
  goals: goalsCommand,
  workstreams: workstreamsCommand,
  workstream: workstreamCommand,
  batches: batchesCommand,
  batch: batchCommand,
  overview: overviewCommand,
  retry: retryCommand,
  status: statusCommand,
  report: reportCommand,
  export: exportData,
  actions: actionsCommand,
  action: actionCommand,
  do: doCommand,
};

/** Whether the CLI has this command; a name every object inherits, such as `constructor`, is not one. */
export const isCommandName = (name: string): name is CommandName => Object.hasOwn(COMMANDS, name);

/** Every command the CLI accepts, so help lists each one and SKILL.md can be checked to name it. */
export const COMMAND_NAMES: readonly CommandName[] = Object.keys(COMMANDS).filter(isCommandName);

const USAGE = `usage: node tendb.mjs ${COMMAND_NAMES.join('|')} ... (help lists them; help <command> gives the signature)`;

export const unknownCommand = (name: string): UnknownCommandError =>
  new UnknownCommandError(`Unknown command "${name}".\n${USAGE}`);

/** Runs one command line, as `node tendb.mjs <argv>` does. */
export async function runCommand(argv: readonly string[], deps: CommandDeps): Promise<void> {
  const [name, ...rest] = argv;
  if (name === undefined) throw new UnknownCommandError(USAGE);
  if (!isCommandName(name)) throw unknownCommand(name);
  checkArguments(name, rest);
  await COMMANDS[name](rest, deps);
}
