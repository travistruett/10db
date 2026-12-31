import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import {
  isEvalKeyEnvName,
  isReservedEnvName,
  type CopyId,
  type PermissionRuleDto,
  type ProjectDto,
} from '@10db/contracts';
import { noCopyName, prepareCommandEnv, withRunTarget, type CopyNameOf } from './command-env';
import { coreBudgetEnv, projectCeilings, type CoreBudget } from './core-budget';
import { DOCKER_COMMAND_ENV, dockerAccess, dockerEnvNames } from './docker-access';
import {
  socketGateEngine,
  stopGateContainerWork,
  writeMarkingShims,
  type GateContainerWork,
} from './gate-container-work';
import { shellAssignments } from './env-file';
import { singleQuoted } from './posix-quote';
import { isEqualOrUnder, pathsEqual } from './protected-reads';
import { buildLaneProfile, isSandboxPath, SandboxProfileError } from './profile';
import {
  laneRootsOf,
  projectAccess,
  projectWritableRoots,
  type ProjectAccessDeps,
} from './project-access';
import {
  acquirePnpmLockDir,
  defaultPnpmLockDir,
  releasePnpmLockDir,
  type SweepLog,
} from './pnpm-lock-dir';
import { createSealedFile, removeSealedFile, type SealedFileKind } from './sealed-file';
import { dataDenyEnforced, splitSecrets } from './secret-stat';
import {
  allowlisted,
  checkRuntime,
  HOST_PATH,
  SRT_SHARED_TEMP,
  type SandboxRuntime,
} from './srt-launch';
import { srtSettings } from './srt-settings';
import {
  createLaneTempDir,
  laneTempRoot,
  removeLaneTempDirAsync,
  SandboxTempDirError,
} from './temp-dir';

/** What the `docker` on a sandboxed gate's PATH says. */
export const DOCKER_REFUSAL =
  "10db: Docker isn't available to sandboxed gates: a gate never gets the Docker socket.";

const SETTINGS_FILE: SealedFileKind = {
  prefix: '10db-gate-',
  suffix: '.json',
  what: 'the gate sandbox settings file',
};
const DOCKER_MARKER = 'docker-refused';
/** Made by the marking `docker` once the gate starts a command in a container. */
const CONTAINER_WORK_MARKER = 'container-work';

export interface GateRunInput {
  /** A project that leaves `sandboxDocker` out gets no Docker, as one with it off does. */
  readonly project: Pick<ProjectDto, 'repoPath' | 'sandboxLoopback'> &
    Partial<Pick<ProjectDto, 'sandboxDocker'>>;
  /** The project env (the login env without billing switches); only allowlisted names reach the gate. */
  readonly env: Readonly<Record<string, string>>;
  /** The project's stored permission rules: their hosts and read paths open as they do for lanes. */
  readonly rules: readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  /** Every project's checkout: their git state stays read-only, and their PATH entries are dropped. */
  readonly checkouts: readonly string[];
  /** The gate command, which `/bin/sh -c` runs inside the sandbox. */
  readonly command: string;
  /**
   * True for a run that installs packages with pnpm, which locks its store in a directory of the
   * system temp dir. That directory opens for reading and writing, and what the run leaves in it
   * other than regular files is removed afterwards. Only a run that executes no repository code (no
   * install scripts, no pnpmfile) should ask: nothing else in the sandbox may write there.
   */
  readonly packageInstall?: boolean;
  /**
   * Checkout-relative env files open for reading, never writing: a Docker live eval run's, whose compose
   * reads them, and a copy's tracked ones (`trackedEnvFiles`). Every other `.env*` stays closed.
   */
  readonly dotEnvReadable?: readonly string[];
  /** The copy the gate's batch runs in (`copyIdForBatch`); absent or null for any other gate. */
  readonly copyId?: CopyId | null;
  /** This run's share of the cores (`coreBudgetEnv`); with none, no budget is set. */
  readonly coreBudget?: CoreBudget;
  /**
   * The port of a pass's copy app (`PORT` and the app address are set last). With `copyId` too, its
   * `dotEnvReadable` files open without Docker: the app's own process reads them, not a container. A run
   * that is not a copy's keeps the refusal. Loopback stays the project's.
   */
  readonly appPort?: number;
  /** The address a start, sign-in or teardown command is told (`RunTarget.appUrl`). */
  readonly appUrl?: string;
  /**
   * One variable set last in the command's env: the models a live eval run tries. Only the live-run
   * path passes it. The name is refused when the shell, a tool or the sandbox reads it, when it
   * reads like a secret, or when the command already has it; the value is a model list, nothing
   * a shell treats as syntax.
   */
  readonly modelEnv?: { readonly name: string; readonly value: string };
  /**
   * A provider key a live eval run spends, set in srt's host env, which the command inherits: never on srt's
   * command line, which srt's debug log echoes. The name must read like a secret and be none the shell, a tool or
   * the sandbox reads; the value is one line.
   */
  readonly secretEnv?: { readonly name: string; readonly value: string };
  /**
   * A pass's commit or merge the builder allowed, which runs here so the hooks it starts are
   * contained: the checkout's own git dir opens for writing, but for what git reads to run a
   * program or to find another git dir, and for every ref but the branch the call moves.
   */
  readonly approvedGit?: {
    readonly gitDir: string;
    /**
     * The branch the call moves (`feat/page`): its ref, the ref's lock and its reflog are the one
     * place under `refs` and `logs` it writes, beside HEAD's reflog. Every other name there, a new
     * one or one that differs only in case included, stays closed.
     */
    readonly branch: string;
    /**
     * The builder's global git config as 10db carries it (`carriedGlobalConfig`): written read-only
     * in the run's temp dir as the command's global config, so the commit has their identity and
     * no hook reads the files it came from.
     */
    readonly globalConfig: string;
  };
  /**
   * A run of 10db's own program whose folder is `project.repoPath` (the review door's), never a
   * project's: the folder opens for reading and writing past a protected read that is or holds it,
   * and is the one place a Unix socket may be bound; `programReads` (the program's bundle or
   * sources, and node) open read-only, and no toolchain does.
   */
  readonly ownFolder?: { readonly programReads: readonly string[] };
}

/**
 * What an approved commit never writes in the git dir it opens: hooks and config (each names a
 * program git runs), `info` (attributes and excludes), a submodule's or a worktree's git dir with
 * their own hooks and config, and the files that point git at another git dir.
 */
const CLOSED_GIT_ENTRIES = [
  'hooks',
  'config',
  'config.worktree',
  'info',
  'modules',
  'worktrees',
  'commondir',
  'gitdir',
  // HEAD names the branch the next approved call moves: a hook that pointed it at `main` would
  // open main's ref to that call. A rebase or a cherry-pick left half done resumes as the builder.
  'HEAD',
  'rebase-merge',
  'rebase-apply',
  'sequencer',
  // A commit or a merge moves only the current branch: every ref and reflog stays as it is, a new
  // name under `refs/` (`MAIN` beside a packed `main` on APFS) included, and the packed refs and a
  // reftable store with them. `branchWrites` reopens the current branch's ref and reflog alone. A
  // replace ref would make the builder's own git show other objects, and a note, a stash or a
  // bisect ref is shown to them.
  'refs',
  'logs',
  'reftable',
  'packed-refs',
  // What a merge writes stays open (MERGE_HEAD, MERGE_MSG, MERGE_MODE, ORIG_HEAD, AUTO_MERGE); what
  // another command left half done does not.
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'REBASE_HEAD',
  'BISECT_LOG',
  'BISECT_START',
  'BISECT_EXPECTED_REV',
  'FETCH_HEAD',
] as const;

/**
 * The files an approved commit or merge writes under the closed `refs` and `logs`: the branch's
 * ref, the lock git renames onto it, its reflog and HEAD's. A branch whose ref would not lie
 * strictly under `refs/heads` as written is refused.
 */
function branchWrites(gitDir: string, branch: string): string[] {
  const heads = join(gitDir, 'refs', 'heads');
  const ref = `${heads}/${branch}`;
  if (
    posix.normalize(ref) !== ref ||
    !isEqualOrUnder(ref, heads) ||
    pathsEqual(ref, heads) ||
    !isSandboxPath(ref)
  )
    throw new SandboxProfileError(
      'approvedGit',
      `${branch}: not a branch name 10db opens for an approved commit`,
    );
  return [
    ref,
    `${ref}.lock`,
    join(gitDir, 'logs', 'HEAD'),
    join(gitDir, 'logs', 'refs', 'heads', branch),
  ];
}

/** Where the run's carried global git config is written, in its temp dir. */
const CARRIED_GLOBAL_CONFIG = 'gitconfig';

/** A path's real path, or the path itself when it has none. */
function realOr(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * The real path of a checkout-relative env file a run may read: it must exist, stay inside the
 * checkout once links are followed, and be a regular file. Anything else is refused, so a link
 * out of the checkout never opens what it leads to.
 */
function openableDotEnv(checkout: string, file: string): string {
  const refuse = (problem: string): never => {
    throw new SandboxProfileError('dotEnvReadable', `${file}: ${problem}`);
  };
  let real: string;
  try {
    real = realpathSync.native(join(checkout, file));
  } catch {
    return refuse('is not a file in the checkout');
  }
  if (!isEqualOrUnder(real, checkout)) return refuse('leads outside the checkout');
  try {
    if (!statSync(real).isFile()) return refuse('is not a regular file');
  } catch (error) {
    if (error instanceof SandboxProfileError) throw error;
    return refuse('is not a file in the checkout');
  }
  return real;
}

/** A model value is a comma list of model ids: no space, quote, `$`, `;` or backslash. */
const MODEL_ENV_VALUE = /^[A-Za-z0-9._/:@,-]{1,1100}$/;
const MODEL_ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/** Refuses a model env that could reach a shell or override a sandbox variable, before anything is made. */
function checkModelEnvShape(modelEnv: { readonly name: string; readonly value: string }): void {
  const { name, value } = modelEnv;
  if (!MODEL_ENV_NAME.test(name) || isReservedEnvName(name))
    throw new SandboxProfileError(
      'modelEnv',
      `${name}: a variable the sandbox does not let a model list use`,
    );
  if (!MODEL_ENV_VALUE.test(value))
    throw new SandboxProfileError(
      'modelEnv',
      `${name}: the models are not a plain list of model ids`,
    );
}

/** Refuses a provider key that is not a secret-looking name of its own or not one line, before anything is made. */
function checkSecretEnvShape(secretEnv: { readonly name: string; readonly value: string }): void {
  const { name, value } = secretEnv;
  if (!isEvalKeyEnvName(name))
    throw new SandboxProfileError('secretEnv', `${name}: a variable a key may not be handed under`);
  if (value === '' || /[\n\r\0]/.test(value))
    throw new SandboxProfileError('secretEnv', `${name}: the key is empty or not one line`);
}

/** One gate run under the sandbox: the process to spawn, and its own temp dir. */
export interface GateRun {
  /** srt's host, which starts the network proxy and runs the command under the profile. */
  readonly file: string;
  readonly args: readonly string[];
  /** The host's env: a fixed PATH, HOME and srt's temp dir. */
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly tmpDir: string;
  /** The env the gate command runs with, set inside the sandbox. */
  readonly commandEnv: Readonly<Record<string, string>>;
  /**
   * How many lines the command line srt is given takes. srt echoes it in its debug log, project env
   * and all, before the command starts; the gate runner drops that many lines.
   */
  readonly commandLines: number;
  /** True once the command has run `docker`, which no sandboxed gate can use. */
  dockerRefused(): boolean;
  /**
   * Stops what the gate started inside containers (`gate-container-work.ts`): null when it started
   * nothing there, or ran with Docker off. Run it once the gate's process group is gone and before
   * `dispose()`. Never rejects.
   */
  stopContainerWork(): Promise<GateContainerWork | null>;
  /**
   * Removes the temp dir and the settings file, off the event loop. Run it once the gate's process
   * group is gone.
   */
  dispose(): Promise<void>;
}

export interface GateSandbox {
  forRun(input: GateRunInput): Promise<GateRun>;
}

export interface GateSandboxDeps extends Omit<ProjectAccessDeps, 'tmpRoot'> {
  /** Where temp dirs are made, `laneTempRoot()` by default; tests pass a short temp root. */
  readonly tmpRoot?: string;
  /** Where pnpm keeps its store locks; tests pass a directory of their own. */
  readonly pnpmLockDir?: string;
  /** Told what a sweep of pnpm's lock directory could not remove; required, so none is lost. */
  readonly log: SweepLog;
  readonly runtime: SandboxRuntime;
  /** The readable name of a gate's copy, set beside its id; none by default. */
  readonly copyName?: CopyNameOf;
}

/** A `docker` that refuses, first on the gate's PATH, and records that the gate asked for it. */
function writeDockerShim(binDir: string, marker: string): void {
  mkdirSync(binDir, { mode: 0o700 });
  const shim = join(binDir, 'docker');
  writeFileSync(
    shim,
    `#!/bin/sh\nprintf '%s\\n' ${singleQuoted(DOCKER_REFUSAL)} >&2\n: > ${singleQuoted(marker)}\nexit 125\n`,
  );
  chmodSync(shim, 0o755);
}

/**
 * Builds each gate run's sandbox from the lane profile: the same reads, protected reads, secret
 * files, git state and hosts, with the checkout and the run's own temp dir writable. The command
 * runs under srt (`@anthropic-ai/sandbox-runtime`, Seatbelt on macOS) with the allowlisted env, set
 * inside the sandbox, so nothing outside it acts on what the gate's env or PATH name.
 */
export function createGateSandbox(deps: GateSandboxDeps): GateSandbox {
  const tmpRoot = deps.tmpRoot ?? laneTempRoot();
  const { filesRoot } = deps;
  return {
    async forRun(input) {
      if (input.modelEnv !== undefined) checkModelEnvShape(input.modelEnv);
      if (input.secretEnv !== undefined) checkSecretEnvShape(input.secretEnv);
      checkRuntime(
        deps.runtime,
        projectWritableRoots(input.checkouts, laneRootsOf({ ...deps, tmpRoot })),
      );
      const access = await projectAccess(
        { ...deps, tmpRoot },
        {
          project: input.project,
          env: input.env,
          rules: input.rules,
          configDirs: [],
          checkouts: input.checkouts,
        },
      );
      const { checkout, toolchain } = access;
      const approved = input.approvedGit;
      const lockPath =
        input.packageInstall === true ? (deps.pnpmLockDir ?? defaultPnpmLockDir()) : null;
      // What an earlier run or a crash left is not trusted either; the directory is swept when the
      // first install run takes it and the last gives it up, never under a pnpm still running.
      if (lockPath !== null) await acquirePnpmLockDir(lockPath, tmpRoot, deps.log);
      let tmpDir: string;
      try {
        tmpDir = createLaneTempDir(tmpRoot);
      } catch (error) {
        if (lockPath !== null)
          await releasePnpmLockDir(lockPath, tmpRoot, deps.log).catch(() => undefined);
        throw error;
      }
      let settingsFile: string | null = null;
      // Both are removed even when one fails; the first failure is then thrown.
      const remove = async (): Promise<void> => {
        const failures: Error[] = [];
        const record = (error: unknown): void => {
          failures.push(
            error instanceof Error
              ? error
              : new SandboxTempDirError("Could not remove the gate's sandbox files"),
          );
        };
        if (settingsFile !== null) {
          try {
            removeSealedFile(settingsFile, filesRoot, SETTINGS_FILE);
          } catch (error) {
            record(error);
          }
        }
        if (lockPath !== null) {
          try {
            await releasePnpmLockDir(lockPath, tmpRoot, deps.log);
          } catch (error) {
            record(error);
          }
        }
        await removeLaneTempDirAsync(tmpDir, tmpRoot).catch(record);
        const [first] = failures;
        if (first !== undefined) throw first;
      };
      try {
        const binDir = join(tmpDir, 'bin');
        const marker = join(tmpDir, DOCKER_MARKER);
        // With the project's Docker switch on the CLI is the real one; off, it refuses.
        const docker = input.project.sandboxDocker ? dockerAccess(deps.home, input.env) : null;
        const runId = randomUUID();
        const containerWork = join(tmpDir, CONTAINER_WORK_MARKER);
        if (docker === null) writeDockerShim(binDir, marker);
        else {
          mkdirSync(binDir, { mode: 0o700 });
          writeMarkingShims(binDir, {
            runId,
            marker: containerWork,
            searchPath: input.env['PATH'] ?? '',
          });
        }
        const inherited = {
          ...allowlisted(
            input.env,
            docker === null ? undefined : new Set(dockerEnvNames(input.env)),
          ),
          ...(docker === null ? {} : DOCKER_COMMAND_ENV),
          TMPDIR: tmpDir,
          ...prepareCommandEnv(tmpDir, deps.home, input.env),
          ...(input.coreBudget === undefined
            ? {}
            : coreBudgetEnv(
                input.coreBudget.share,
                input.env,
                projectCeilings(checkout, [input.command], input.coreBudget.readCheckoutFile),
              )),
          PATH: [binDir, ...(input.env['PATH'] ? [input.env['PATH']] : [])].join(':'),
        };
        // Only a run told of an app owns `PORT` and the app address; any other run keeps the env's.
        const commandEnv: Record<string, string> = withRunTarget(
          inherited,
          input,
          deps.copyName ?? noCopyName,
        );
        if (input.modelEnv !== undefined) {
          const { name, value } = input.modelEnv;
          if (name in commandEnv)
            throw new SandboxProfileError(
              'modelEnv',
              `${name}: the command already has this variable`,
            );
          commandEnv[name] = value;
        }
        // The builder's identity rides in a file of the run's own, never the files it came from.
        const carriedConfig = join(tmpDir, CARRIED_GLOBAL_CONFIG);
        if (approved !== undefined) {
          writeFileSync(carriedConfig, approved.globalConfig, { mode: 0o400 });
          commandEnv['GIT_CONFIG_GLOBAL'] = carriedConfig;
        }
        if (input.secretEnv !== undefined && input.secretEnv.name in commandEnv)
          throw new SandboxProfileError(
            'secretEnv',
            `${input.secretEnv.name}: the command already has this variable`,
          );
        const opened = (input.dotEnvReadable ?? []).map((file) => openableDotEnv(checkout, file));
        if (opened.length > 0 && docker === null && !(input.appPort !== undefined && input.copyId))
          throw new SandboxProfileError(
            'dotEnvReadable',
            'env files open for reading only in a run with Docker on',
          );
        for (const [i, file] of opened.entries()) {
          if (!access.checkoutSecrets.some((secret) => pathsEqual(realOr(secret), file)))
            throw new SandboxProfileError(
              'dotEnvReadable',
              `${input.dotEnvReadable?.[i] ?? file}: is not a secret env file of the checkout`,
            );
        }
        const secrets = splitSecrets(
          checkout,
          access.checkoutSecrets.filter((file) => !opened.some((o) => pathsEqual(realOr(file), o))),
          dataDenyEnforced(deps.runtime),
        );
        const profile = buildLaneProfile({
          checkout,
          tmpDir,
          protectedReads: access.protectedReads,
          secretFiles: secrets.closed,
          toolchainSecrets: toolchain.secretFiles,
          // 10db's own program reads node and its own files, never the builder's toolchains.
          toolchainReads: input.ownFolder === undefined ? toolchain.reads : [],
          toolchainPatterns: input.ownFolder === undefined ? toolchain.patterns : [],
          allowedDomains: access.hosts,
          readList: access.readList,
          extraReads: [
            ...access.gitReads,
            ...(lockPath === null ? [] : [lockPath]),
            ...(docker?.reads ?? []),
            ...(input.ownFolder?.programReads ?? []),
          ],
          // srt opens nothing for writing by itself, unlike Claude Code, which opens the checkout.
          extraWrites: [
            checkout,
            ...(lockPath === null ? [] : [lockPath]),
            ...(docker?.writes ?? []),
          ],
          denyWrites: [
            ...(approved === undefined
              ? access.gitState
              : [
                  ...access.gitState.filter(
                    (path) => !pathsEqual(realOr(path), realOr(approved.gitDir)),
                  ),
                  ...CLOSED_GIT_ENTRIES.map((name) => join(approved.gitDir, name)),
                  carriedConfig,
                ]),
            ...access.otherCheckouts,
            ...SRT_SHARED_TEMP,
            ...access.pinnedTools,
            // An existing .env is untracked and can't be recovered, so it is never appended or truncated.
            ...secrets.statVisible,
            ...opened,
            ...access.checkoutSecrets,
          ],
          ...(approved === undefined
            ? {}
            : { writeAllowsWithinDeny: branchWrites(approved.gitDir, approved.branch) }),
          // srt reads the settings file before the sandbox starts; the command reads no file here.
          sandboxRoots: access.sandboxRoots,
          ownFiles: [],
          setupReads: [],
          setupSecrets: [],
          loopback: input.project.sandboxLoopback,
          dockerSockets: docker?.sockets ?? [],
          deniedEnvNames: [],
          ...(input.ownFolder === undefined ? {} : { ownDir: checkout }),
        });
        // Set inside the sandbox, after srt's own variables: `env` there replaces PATH and drops
        // the host's temp variable, and the command never sees the host's env otherwise. srt exits
        // 0 when its own child dies by TERM or INT, so the command is never that child: the shell
        // srt starts waits for it and exits with a status, and its traps turn a TERM or INT it is
        // sent itself (from the gate's own group or from srt) into a failing one.
        const inner = [
          "trap 'exit 143' TERM; trap 'exit 130' INT;",
          '/usr/bin/env -u CLAUDE_CODE_TMPDIR -u SRT_DEBUG',
          ...shellAssignments(commandEnv),
          '/bin/sh -c',
          singleQuoted(input.command),
          '; exit $?',
        ].join(' ');
        settingsFile = createSealedFile(
          filesRoot,
          SETTINGS_FILE,
          JSON.stringify(srtSettings(profile, secrets.statVisible), null, 2),
        );
        let disposed: Promise<void> | null = null;
        let swept: Promise<GateContainerWork | null> | null = null;
        return {
          file: deps.runtime.node,
          args: [deps.runtime.cli, '--settings', settingsFile, '-c', inner],
          // SRT_DEBUG makes srt's proxy say which host it refused; the gate runner reads that line and keeps
          // the rest of the debug log out of the evidence. The command never sees the variable.
          // A provider key rides here alone: srt runs the command with its own env, which the inner `env` keeps, and
          // never prints that env, while the command line above is in its debug log.
          env: {
            ...(input.secretEnv === undefined
              ? {}
              : { [input.secretEnv.name]: input.secretEnv.value }),
            PATH: HOST_PATH,
            HOME: deps.home,
            CLAUDE_CODE_TMPDIR: tmpDir,
            SRT_DEBUG: '1',
          },
          cwd: checkout,
          tmpDir,
          commandEnv,
          commandLines: inner.split('\n').length,
          dockerRefused() {
            try {
              // The gate can write its temp dir, so the marker is only looked at, never followed.
              return lstatSync(marker).isFile();
            } catch {
              return false;
            }
          },
          stopContainerWork() {
            swept ??= (() => {
              if (docker === null) return Promise.resolve(null);
              try {
                // The gate can write its temp dir, so the marker is only looked at, never followed.
                if (!lstatSync(containerWork).isFile()) return Promise.resolve(null);
              } catch {
                return Promise.resolve(null);
              }
              return stopGateContainerWork(socketGateEngine(docker.sockets), runId);
            })();
            return swept;
          },
          dispose() {
            disposed ??= remove();
            return disposed;
          },
        };
      } catch (error) {
        // The error that stopped the run is the one to report.
        await remove().catch(() => undefined);
        throw error;
      }
    },
  };
}
