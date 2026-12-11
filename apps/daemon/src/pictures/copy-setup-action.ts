import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { AppCommandIntent, CommandRunPlace, type ProjectFileActions } from '@10db/contracts';
import { copyAppPort } from '../sandbox';
import type { CopyAppProject } from './copy-app';
import type { TaskCopy } from './copy-task';
import type { SignInDeps } from './sign-in';
import { loginOutputTail } from './sign-in-output';
import { browserDir } from './storage-state';

// The setup action a committed 10db.json names, run in a copy before its app: under the gate's sandbox
// in the copy's folder, told the same copy id, port and address its app is. Its log is kept as a copy
// app's is: 0600 under the data directory, removed once the run ends.

/** The longest a setup action may run: an install or a database template takes minutes. */
const SETUP_ACTION_TIMEOUT_MS = 20 * 60_000;

/** How a copy's setup action runs: the copy app's port, its tracked env files and where to show its log. */
export interface ServingSetup {
  readonly port?: number;
  readonly envFiles?: readonly string[];
  readonly onLog?: (path: string) => void;
}

export type SetupActionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      /** A sentence saying what went wrong, by itself. */
      readonly problem: string;
      readonly output: string;
      /** The sandbox refused the command Docker: the machine's setting, not the project's command. */
      readonly dockerRefused?: true;
    };

/**
 * Runs `action` in the copy and answers whether it exited 0. `onLog` is told its log's path while it
 * runs, so a live log can show it; the log is removed when the run ends. A run that was not stopped is
 * kept as the action's last run.
 */
export async function runSetupAction(
  deps: SignInDeps,
  project: CopyAppProject,
  action: NonNullable<ProjectFileActions['setup']>,
  copy: TaskCopy,
  signal: AbortSignal,
  serving: ServingSetup = {},
): Promise<SetupActionResult> {
  const result = await runInCopy(deps, project, action, copy, signal, serving);
  if (!signal.aborted)
    deps.ran?.(project.id, AppCommandIntent.Setup, action.command, {
      ok: result.ok,
      where: CommandRunPlace.Copy,
      problem: result.ok ? null : result.problem,
      output: result.ok ? '' : result.output,
      appUrl: project.appUrl,
    });
  return result;
}

async function runInCopy(
  deps: SignInDeps,
  project: CopyAppProject,
  action: NonNullable<ProjectFileActions['setup']>,
  copy: TaskCopy,
  signal: AbortSignal,
  serving: ServingSetup,
): Promise<SetupActionResult> {
  const named = `The setup action "${action.name}" in 10db.json`;
  const dir = browserDir(deps.dataDir, project.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const logPath = join(dir, `copy-setup-${String(deps.now())}.log`);
  // Made before the command runs, so the runner's write keeps this mode.
  closeSync(openSync(logPath, 'wx', 0o600));
  serving.onLog?.(logPath);
  try {
    const result = await deps.gate.run({
      project: {
        repoPath: copy.folder,
        sandboxLoopback: project.sandboxLoopback,
        sandboxDocker: project.sandboxDocker,
      },
      command: action.command,
      logPath,
      timeoutMs: SETUP_ACTION_TIMEOUT_MS,
      env: deps.sessionEnv(),
      rules: deps.rules(project),
      checkouts: deps.checkouts(),
      copyId: copy.copyId,
      appPort: serving.port ?? copyAppPort(copy.copyId),
      ...(serving.envFiles === undefined ? {} : { dotEnvReadable: serving.envFiles }),
      signal,
    });
    if (result.aborted) return { ok: false, problem: `${named} was stopped`, output: '' };
    const refusal = result.dockerRefused === true ? ({ dockerRefused: true } as const) : {};
    if (result.timedOut)
      return {
        ok: false,
        problem: `${named} ran out of time after ${String(SETUP_ACTION_TIMEOUT_MS / 60_000)} minutes`,
        output: loginOutputTail(result.tail),
        ...refusal,
      };
    if (result.exitCode !== 0)
      return {
        ok: false,
        problem: `${named} failed (exit ${String(result.exitCode)})`,
        output: loginOutputTail(result.tail),
        ...refusal,
      };
    return { ok: true };
  } finally {
    rmSync(logPath, { force: true });
  }
}
