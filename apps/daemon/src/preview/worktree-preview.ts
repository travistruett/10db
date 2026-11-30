import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  APP_URL_VARIABLE,
  AppUrl,
  type CopyId,
  type PermissionRuleDto,
  type ProjectDto,
} from '@10db/contracts';
import type { Logger } from '../log';
import type { GateResult, GateRunner } from '../verify';
import { openPreviewLedger, type PreviewLedger, type PreviewLedgers } from './preview-ledger';
import { answers as defaultAnswers } from './probe';
import { addressOnPort, commandOnPort } from './worktree-port';

// A lane in a worktree has no app of its own: the project's preview serves the shared checkout. For the
// length of one check, 10db runs the project's preview command in the worktree, under the gate's sandbox,
// on a loopback port no other preview uses, and stops it when the check is done or the lane ends.

/** The longest a timer can wait: the preview runs until it is stopped, with no timeout of its own. */
const NO_TIMEOUT_MS = 2 ** 31 - 1;
/** The output lines a failed start's answer keeps. */
const TAIL_LINES = 12;
/** How many free ports are asked for before giving up on one no other preview holds. */
const PORT_TRIES = 5;

export interface WorktreePreviewTiming {
  /** How long a started preview may take to answer: a dev server's first build is slow. */
  readonly answerWithinMs: number;
  /** How often the address is looked at while it starts. */
  readonly probeEveryMs: number;
  /** How long a stopped command may take to exit before its tree is ended without it. */
  readonly stopWithinMs: number;
}

const DEFAULT_TIMING: WorktreePreviewTiming = {
  answerWithinMs: 120_000,
  probeEveryMs: 1_000,
  stopWithinMs: 10_000,
};

export interface WorktreePreviewDeps {
  /** The unslotted gate runner, as the shared preview's: the command runs under the gate's sandbox. */
  readonly gate: GateRunner;
  readonly dataDir: string;
  readonly sessionEnv: () => Readonly<Record<string, string>>;
  readonly rules: (
    project: ProjectDto,
  ) => readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  readonly checkouts: () => readonly string[];
  readonly logger: Logger;
  /** Where its processes are remembered for a later start to reap; null keeps no ledger. */
  readonly ledgers?: PreviewLedgers | null;
  /** Whether anything answers at an address; a real look by default. */
  readonly answers?: (appUrl: string) => Promise<boolean>;
  /** A loopback port nothing listens on; the system's pick by default. */
  readonly freePort?: () => Promise<number>;
  readonly timing?: Partial<WorktreePreviewTiming>;
}

export interface WorktreeServeInput {
  readonly project: ProjectDto;
  /** The worktree the command runs in. */
  readonly folder: string;
  /** The separate copy the worktree is, so its command can pick the copy's databases; null for none. */
  readonly copyId: CopyId | null;
  /** Ports the preview may not take beside the app address's own: the daemon's. */
  readonly avoid: readonly number[];
  /** Aborted when the lane ends: the preview stops with it. */
  readonly signal: AbortSignal;
}

/** The worktree's app answering at its own address, or why it does not. */
export type WorktreeServed =
  | { readonly ok: true; readonly appUrl: AppUrl; stop(): Promise<void> }
  | { readonly ok: false; readonly why: string };

export interface WorktreePreviews {
  /** Starts the project's preview command in the worktree and waits until it answers on its own port. */
  serve(input: WorktreeServeInput): Promise<WorktreeServed>;
  /** Stops every worktree preview. */
  stop(): Promise<void>;
}

interface Run {
  readonly port: number;
  readonly abort: AbortController;
  /** Settles with the command's result once it exited and its ledger let go; null when it could not run. */
  readonly done: Promise<GateResult | null>;
  readonly ledger: PreviewLedger | null;
}

/** A loopback port the system had free a moment ago. */
function systemFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

const portOf = (appUrl: string): number => {
  const url = new URL(appUrl);
  return url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
};

const tailOf = (output: string): string => output.trim().split('\n').slice(-TAIL_LINES).join('\n');

/** A real timer on purpose: it paces a real child process, as the shared preview's do. */
const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function createWorktreePreviews(deps: WorktreePreviewDeps): WorktreePreviews {
  const timing = { ...DEFAULT_TIMING, ...deps.timing };
  const answers = deps.answers ?? defaultAnswers;
  const freePort = deps.freePort ?? systemFreePort;
  const log = deps.logger;
  const runs = new Set<Run>();
  const life = { stopping: false };
  /** Read through a call, so a check after an await sees what stop() set meanwhile. */
  const stopped = (): boolean => life.stopping;

  async function end(run: Run): Promise<void> {
    if (!runs.delete(run)) return;
    run.abort.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const exited = await Promise.race([
      run.done.then(() => true),
      new Promise<boolean>((resolve) => {
        // A real timer on purpose: it bounds a real child process.
        timer = setTimeout(() => {
          resolve(false);
        }, timing.stopWithinMs);
      }),
    ]);
    clearTimeout(timer);
    // A descendant in a group of its own can hold the output open: the ledger ends the tree it saw.
    if (!exited) await run.ledger?.end();
    log.info({ port: run.port, exited }, 'a worktree preview was stopped');
  }

  /** A port no running worktree preview, the app address or `avoid` names; null when none came up. */
  async function pickPort(taken: ReadonlySet<number>): Promise<number | null> {
    for (let i = 0; i < PORT_TRIES; i += 1) {
      const port = await freePort();
      if (port > 0 && !taken.has(port) && ![...runs].some((r) => r.port === port)) return port;
    }
    return null;
  }

  function launch(input: WorktreeServeInput, command: string, port: number, appUrl: string): Run {
    const { project } = input;
    const abort = new AbortController();
    const ledger = deps.ledgers
      ? openPreviewLedger(deps.ledgers, (failure, error) => {
          log.warn(
            { projectId: project.id, failure, err: error },
            'a worktree preview ledger failed',
          );
        })
      : null;
    const done = deps.gate
      .run({
        // No project id, as the shared preview's run: 10db never turns the project's Docker on for it.
        project: {
          repoPath: input.folder,
          sandboxLoopback: project.sandboxLoopback,
          sandboxDocker: project.sandboxDocker,
        },
        command: commandOnPort(command, appUrl, port),
        logPath: join(deps.dataDir, 'preview', `${project.id}-worktree-${String(port)}.log`),
        timeoutMs: NO_TIMEOUT_MS,
        env: { ...deps.sessionEnv(), [APP_URL_VARIABLE]: addressOnPort(appUrl, port) },
        rules: deps.rules(project),
        checkouts: deps.checkouts(),
        copyId: input.copyId,
        signal: abort.signal,
        onSpawn: (pid) => {
          void ledger?.track(pid);
        },
      })
      .then(
        (result): GateResult | null => result,
        (error: unknown) => {
          log.error({ projectId: project.id, err: error }, 'a worktree preview could not run');
          return null;
        },
      )
      .then(async (result) => {
        await ledger?.end();
        return result;
      });
    const run: Run = { port, abort, done, ledger };
    runs.add(run);
    return run;
  }

  async function serve(input: WorktreeServeInput): Promise<WorktreeServed> {
    const { project } = input;
    const command = project.previewCommand;
    const appUrl = project.appUrl;
    if (appUrl === null) return { ok: false, why: 'the project has no app address' };
    if (command === null)
      return {
        ok: false,
        why: 'the project has no preview command in Project Settings › App Preview, so 10db has nothing to run in this worktree',
      };
    if (!project.sandboxLoopback)
      return {
        ok: false,
        why: "a worktree's preview needs Allow localhost in Project Settings › Sandbox: the gate's sandbox lets nothing listen without it",
      };
    if (stopped() || input.signal.aborted) return { ok: false, why: 'the check was stopped' };
    const port = await pickPort(new Set([portOf(appUrl), ...input.avoid]));
    if (port === null) return { ok: false, why: 'no free port was found for its preview' };
    const own = AppUrl.parse(addressOnPort(appUrl, port));
    // Whether the shared address answered before: a command that hard-codes its port serves there instead.
    const sharedBefore = await answers(appUrl);
    const run = launch(input, command, port, appUrl);
    const onAbort = (): void => void end(run);
    input.signal.addEventListener('abort', onAbort, { once: true });
    const fail = async (why: string): Promise<WorktreeServed> => {
      input.signal.removeEventListener('abort', onAbort);
      await end(run);
      return { ok: false, why };
    };
    log.info({ projectId: project.id, port }, 'a worktree preview started');
    /** A command that exits 0 may have left its server running in the background: only a failure ends the wait. */
    const failed: { result?: GateResult | null } = {};
    void run.done.then((result) => {
      if (result?.exitCode !== 0) failed.result = result;
    });
    const deadline = Date.now() + timing.answerWithinMs;
    const howToMove = `10db runs it with PORT=${String(port)}${new URL(appUrl).port === '' ? '' : ` and moves ${String(portOf(appUrl))} on its command line to ${String(port)}`}; make it take its port from that, so a worktree can serve its own app`;
    /** Read through a call: the lane may end during an await. */
    const laneEnded = (): boolean => input.signal.aborted;
    for (;;) {
      if (stopped() || laneEnded()) return fail('the check was stopped');
      if (await answers(own)) break;
      if ('result' in failed) {
        const result = failed.result ?? null;
        const tail = result === null ? '' : tailOf(result.tail);
        return fail(
          `\`${command}\` exited${result === null ? '' : ` (exit ${String(result.exitCode)})`} before it answered at ${own}; if it serves a fixed port, ${howToMove}${tail === '' ? '' : `:\n${tail}`}`,
        );
      }
      if (Date.now() >= deadline) {
        const servedShared = !sharedBefore && (await answers(appUrl));
        return fail(
          servedShared
            ? `\`${command}\` can't take another port: it served the project's own address ${appUrl} instead of ${own}. ${howToMove}`
            : `nothing answered at ${own} in ${String(Math.round(timing.answerWithinMs / 1000))} seconds, so \`${command}\` may not take another port. ${howToMove}`,
        );
      }
      await pause(timing.probeEveryMs);
    }
    log.info({ projectId: project.id, port }, 'a worktree preview answers');
    return {
      ok: true,
      appUrl: own,
      async stop() {
        input.signal.removeEventListener('abort', onAbort);
        await end(run);
      },
    };
  }

  return {
    serve,
    async stop() {
      life.stopping = true;
      await Promise.all([...runs].map((run) => end(run)));
    },
  };
}
