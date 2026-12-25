import {
  AppCommandIntent,
  CommandRunPlace,
  type BatchId,
  type CopyId,
  type PermissionRuleDto,
  type ProjectDto,
} from '@10db/contracts';
import { join } from 'node:path';
import type { Clock } from '../clock';
import type { CommandRecorder } from '../pictures';
import type { GateResult, GateRunner } from '../verify';
import type { Logger } from '../log';

/** Runs a copy's pinned teardown command. */
export interface CopyTeardown {
  /**
   * Runs `command` in `project.repoPath` (a scratch worktree of the pinned commit) under the gate's
   * sandbox, with the copy's id in its environment. It takes no gate slot: a long gate never holds a
   * teardown, as the dev login's run doesn't.
   */
  run(input: {
    readonly project: ProjectDto;
    /** Null for a test of the project's commands, whose copy belongs to no batch. */
    readonly batchId: BatchId | null;
    readonly copyId: CopyId;
    readonly command: string;
    /** The port the copy's app had, set as `PORT` as it was for the app; null when the copy never had one. */
    readonly appPort?: number | null;
    /** Checkout-relative env files the command may read: the copy's tracked ones. Honoured with `appPort` only. */
    readonly dotEnvReadable?: readonly string[];
    /** False when the run is not the project's own teardown (a draft's): it is not kept as its last run. */
    readonly recorded?: boolean;
    /** Runs the command with no Docker, whatever the project's switch says; one that asks for it is not kept as its last run. */
    readonly withoutDocker?: boolean;
    readonly signal: AbortSignal;
  }): Promise<GateResult>;
}

export interface CopyTeardownDeps {
  readonly gate: GateRunner;
  readonly clock: Clock;
  readonly dataDir: string;
  readonly logger: Logger;
  readonly timeoutMs: number;
  readonly sessionEnv: () => Readonly<Record<string, string>>;
  readonly rules: (
    project: ProjectDto,
  ) => readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  readonly checkouts: () => readonly string[];
  /** Keeps how a command went, for Settings. */
  readonly ran?: CommandRecorder;
}

export function createCopyTeardown(deps: CopyTeardownDeps): CopyTeardown {
  return {
    async run(input) {
      const logPath = join(
        deps.dataDir,
        'logs',
        'teardown',
        `${input.batchId === null ? `try-${input.copyId}` : `batch-${input.batchId}`}-${String(deps.clock.now().getTime())}.log`,
      );
      deps.logger.info({ batchId: input.batchId, logPath }, 'copy teardown started');
      const result = await deps.gate.run({
        // A run that names its project is given the project's own Docker switch, so this one names none.
        project:
          input.withoutDocker === true
            ? {
                repoPath: input.project.repoPath,
                sandboxLoopback: input.project.sandboxLoopback,
                sandboxDocker: false,
              }
            : input.project,
        command: input.command,
        copyId: input.copyId,
        ...(input.appPort == null ? {} : { appPort: input.appPort }),
        ...(input.appPort == null || input.dotEnvReadable === undefined
          ? {}
          : { dotEnvReadable: input.dotEnvReadable }),
        logPath,
        timeoutMs: deps.timeoutMs,
        env: deps.sessionEnv(),
        rules: deps.rules(input.project),
        checkouts: deps.checkouts(),
        signal: input.signal,
      });
      // A command that asked for the Docker it was denied says nothing of the project's own teardown.
      const denied = input.withoutDocker === true && result.dockerRefused === true;
      if (!result.aborted && input.recorded !== false && !denied) {
        const ok = result.exitCode === 0 && !result.timedOut;
        deps.ran?.(input.project.id, AppCommandIntent.Teardown, input.command, {
          ok,
          where: CommandRunPlace.Copy,
          problem: ok
            ? null
            : result.timedOut
              ? 'The teardown did not finish in time'
              : `The teardown failed (exit ${String(result.exitCode)})`,
          output: ok ? '' : result.tail,
          appUrl: input.project.appUrl,
        });
      }
      return result;
    },
  };
}
