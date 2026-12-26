import {
  ConversationItemBody,
  ConversationItemKind,
  ConversationOwnerKind,
  COPY_ID_VARIABLE,
  COPY_NAME_VARIABLE,
  errorText,
  TaskStatus,
  ToolCallKind,
  ToolCallStatus,
  type PassId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  conversationOf,
  getBatch,
  getPass,
  getProject,
  latestWorkstreamOf,
  listItems,
  openCopySetupTasks,
  passCopyFacts,
  patchPassCopy,
  setTaskStatus,
  type DbReader,
} from '@10db/db';
import type { StateStore } from '../events';
import type { Git } from '../git';
import { unwrapShell } from '../guard';
import type { Logger } from '../log';
import { restoreCopyToStart, seededByTheCut } from './copy-restore';
import { projectAtCheckout } from './checkout';
import type { CopyTeardown } from './copy-teardown-run';

// A pass's copy found at `setting_up` was left mid-setup by a copy setup session of an earlier release
// (`decisions/2026-12-25-the-copy-setup-agent-is-removed.md`). Nothing resumes that session: its lane and
// task end, the last clean teardown it ran is run, and the copy goes back to its start.

/** What a pass's copy left mid-setup is dropped through. */
export interface CopySetupDrop {
  /**
   * Safe to repeat: a copy with no session left only has its files restored. A stop cuts the teardown and
   * leaves the files as they are, so a Discard or a shutdown never waits on it; the session still ends and
   * its teardown stays pinned.
   */
  abandon(passId: PassId, signal: AbortSignal): Promise<void>;
}

export interface CopySetupDropDeps {
  readonly state: StateStore;
  readonly git: Pick<Git, 'restoreCopy' | 'ignoredDirectories' | 'filesAt'>;
  readonly runner: { cancel(id: WorkstreamId): Promise<void> };
  readonly teardown: CopyTeardown;
  readonly logger: Logger;
}

/** The build tools whose targets read the copy's variables from the environment. */
const TARGET_RUNNERS = /^(make|npm|pnpm|yarn|just|task)\b/;

/** A command that reads the copy's id or its readable name. */
const NAMES_THE_COPY = new RegExp(`\\b(${COPY_ID_VARIABLE}|${COPY_NAME_VARIABLE})\\b`);

/** What Codex records a command under (`harnessTool`); Claude Code records `Bash`. */
const CODEX_COMMAND = 'command';

/**
 * A command that undoes what the app command made: one that names the copy's id or name and says it takes
 * something down, or a make, npm, pnpm, yarn, just or task target whose name says it takes down a copy
 * (`copy-teardown`, `copy:down`), which reads them from env. A plain `make down` is the builder's own stack's
 * target and is never replayed: 10db runs a teardown again here and at Discard, unjudged.
 */
function looksLikeTeardown(command: string): boolean {
  if (
    NAMES_THE_COPY.test(command) &&
    /\b(down|teardown|destroy|clean|rm|stop|drop|remove)\b/i.test(command)
  )
    return true;
  return (
    TARGET_RUNNERS.test(command.trim()) &&
    /\bcopy[-:_]?(teardown|down|destroy)\b|\b(teardown|down|destroy)[-:_]copy\b/i.test(command)
  );
}

/**
 * The last Bash call of the session that exited 0 and reads as a teardown, from the calls its lane recorded,
 * never from the model's word.
 */
function lastCleanTeardown(db: DbReader, taskId: TaskId): string | null {
  const conversation = conversationOf(db, { kind: ConversationOwnerKind.Task, id: taskId });
  if (conversation === null) return null;
  const ran = listItems(db, conversation.id).flatMap((item) => {
    if (item.kind !== ConversationItemKind.ToolCall) return [];
    const call = ConversationItemBody.tool_call.safeParse(item.body);
    if (!call.success || call.data.kind !== ToolCallKind.Command) return [];
    const { status, command, harnessTool, exitCode } = call.data;
    if (status === ToolCallStatus.Denied || status === ToolCallStatus.Running || exitCode !== 0)
      return [];
    return [harnessTool === CODEX_COMMAND ? unwrapShell(command) : command];
  });
  return ran.findLast(looksLikeTeardown) ?? null;
}

export function createCopySetupDrop(deps: CopySetupDropDeps): CopySetupDrop {
  const db: DbReader = deps.state.db;

  /** Stops the task's lane and removes the task, whatever the lane was doing. */
  async function dropTask(taskId: TaskId): Promise<void> {
    const ws = latestWorkstreamOf(db, taskId);
    if (ws !== undefined)
      await deps.runner.cancel(ws.id).catch((error: unknown) => {
        deps.logger.warn({ taskId, err: errorText(error) }, 'a setup lane was not stopped');
      });
    deps.state.write((w) => {
      setTaskStatus(w, taskId, TaskStatus.Cancelled);
    });
  }

  /** Pins `command` as the pass's teardown when none is pinned: a Discard then drops what the tries left. */
  function pinTeardown(passId: PassId, command: string, sha: string): void {
    if (passCopyFacts(db, passId).teardownCommand !== null) return;
    deps.state.write((w) => {
      patchPassCopy(w, passId, { teardownCommand: command, teardownSha: sha });
    });
  }

  async function runTeardown(passId: PassId, command: string, signal: AbortSignal): Promise<void> {
    const pass = getPass(db, passId);
    const folder = pass.copy.folder;
    const { copyId, appPort } = passCopyFacts(db, passId);
    if (folder === null || copyId === null) return;
    const result = await deps.teardown
      .run({
        project: projectAtCheckout(getProject(db, pass.projectId), folder),
        batchId: pass.batchId,
        copyId,
        command,
        appPort,
        signal,
      })
      .catch((error: unknown) => {
        deps.logger.warn({ passId, err: errorText(error) }, 'a setup teardown did not run');
        return null;
      });
    if (result !== null && result.exitCode !== 0)
      deps.logger.warn({ passId, exitCode: result.exitCode }, 'a setup teardown exited non-zero');
  }

  async function abandon(passId: PassId, signal: AbortSignal): Promise<void> {
    const pass = getPass(db, passId);
    const earlier = openCopySetupTasks(db, passId);
    const teardowns = earlier.flatMap((taskId) => lastCleanTeardown(db, taskId) ?? []);
    // Pinned first: a task once cancelled is not looked at again, so a crash after it would lose its teardown.
    for (const command of teardowns) pinTeardown(passId, command, pass.startSha);
    // Every lane is ended before anything is awaited: a restart queued it again, and it must not launch.
    await Promise.all(earlier.map(dropTask));
    for (const command of teardowns) {
      // Stopped: what the pin holds runs when the copy is retired.
      if (signal.aborted) return;
      await runTeardown(passId, command, signal);
    }
    if (signal.aborted) return;
    const project = getProject(db, pass.projectId);
    const folder = pass.copy.folder;
    const branch = getBatch(db, pass.batchId).branch;
    if (folder === null || branch === null || passCopyFacts(db, passId).copyId === null) return;
    // Worked out from the project's checkout and the start commit, never from the copy a session wrote in.
    const seeded = await seededByTheCut(deps.git, {
      main: project.repoPath,
      startSha: pass.startSha,
      seedNames: project.worktreeSeed,
    });
    await restoreCopyToStart(deps.git, { copy: folder, branch, start: pass.startSha, seeded });
  }

  return { abandon };
}
