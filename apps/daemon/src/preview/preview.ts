import { join } from 'node:path';
import {
  EventType,
  ProjectId,
  type DaemonEvent,
  type PermissionRuleDto,
  type ProjectDto,
} from '@10db/contracts';
import { getProject } from '@10db/db';
import type { EventBus, StateStore } from '../events';
import type { Logger } from '../log';
import type { GateResult, GateRunner } from '../verify';
import { openPreviewLedger, type PreviewLedger, type PreviewLedgers } from './preview-ledger';
import { answers as defaultAnswers } from './probe';
import { RESTART_WINDOW_MS, RESTARTS_IN_WINDOW, restartsLeft } from './restart-budget';

// The project's preview in Your folder, kept up for the pictures taken outside a pass (a pass's own
// app runs in its copy: `pass-apps.ts`). While a hold keeps it, 10db runs the project's preview command
// under the gate's sandbox at the project's app address, unless something answers there already, and
// restarts it a few times; what a pass's header would say goes to the hold's `say`.

/** The longest a timer can wait: the preview runs until it is stopped, with no timeout of its own. */
const NO_TIMEOUT_MS = 2 ** 31 - 1;
/** The output lines a stopped preview's notice keeps. */
const TAIL_LINES = 20;

export interface PreviewTiming {
  /** The pause before a preview that exited is started again. */
  readonly restartAfterMs: number;
  /** How long a started preview may take to answer before the header says it doesn't yet. */
  readonly answerWithinMs: number;
  /** How often a starting preview's address is looked at. */
  readonly probeEveryMs: number;
  /** How long a stopped preview's command may take to exit before its tree is ended without it. */
  readonly stopWithinMs: number;
  /** How long a hold keeps the preview past its last ask. */
  readonly holdMs: number;
  /** How long a hold's ask waits for the app to answer. */
  readonly holdAnswerWithinMs: number;
}

const DEFAULT_TIMING: PreviewTiming = {
  restartAfterMs: 2_000,
  answerWithinMs: 120_000,
  probeEveryMs: 1_000,
  stopWithinMs: 10_000,
  holdMs: 5 * 60_000,
  holdAnswerWithinMs: 60_000,
};

export interface PreviewDeps {
  readonly state: StateStore;
  readonly bus: EventBus;
  /** The unslotted gate runner, as the dev login's: the preview runs under the gate's sandbox. */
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
  readonly timing?: Partial<PreviewTiming>;
}

/** What a hold found: the app answers, or why it does not. */
export type HoldAnswer = { readonly up: true } | { readonly up: false; readonly why: string };

export interface Preview {
  /** Starts or stops the project's preview to match its settings and whether a hold keeps it. */
  ensure(projectId: ProjectId): Promise<void>;
  /** A picture found nothing answering at the app address: keeps the preview up, as a hold does. */
  lost(projectId: ProjectId): Promise<void>;
  /** Restart Preview: forgets the exits that stopped it and starts it again. */
  restart(projectId: ProjectId): Promise<void>;
  /**
   * Keeps the project's preview up for the hold's length past this ask, and answers
   * whether the app answers within its deadline, else why not (at once when there is no app address, or
   * nothing can serve it). Each ask renews the hold. `say` is told what a header would show.
   */
  hold(projectId: ProjectId, say?: (line: string) => void): Promise<HoldAnswer>;
  /** Stops every preview and follows nothing more. */
  stop(): Promise<void>;
}

interface Run {
  readonly command: string;
  readonly appUrl: string;
  readonly abort: AbortController;
  /** Settles once the command exited and its ledger let go. */
  readonly done: Promise<void>;
  readonly ledger: PreviewLedger | null;
  /** Whether the slow-start line was said. */
  said: boolean;
}

const portOf = (appUrl: string): number => {
  const url = new URL(appUrl);
  return url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
};

const tailOf = (output: string): string => output.trim().split('\n').slice(-TAIL_LINES).join('\n');

export function startPreview(deps: PreviewDeps): Preview {
  const { db } = deps.state;
  const timing = { ...DEFAULT_TIMING, ...deps.timing };
  const answers = deps.answers ?? defaultAnswers;
  const log = deps.logger;
  const runs = new Map<ProjectId, Run>();
  const exits = new Map<ProjectId, number[]>();
  /** The command that used up its restarts: it stays stopped until Restart or a new command. */
  const gaveUp = new Map<ProjectId, string>();
  /** Each project's reconciles run one at a time. */
  const queues = new Map<ProjectId, Promise<void>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  /** Projects held up: each hold's timer, and where what a header would say goes. */
  const holds = new Map<
    ProjectId,
    {
      readonly timer: ReturnType<typeof setTimeout>;
      readonly say: ((line: string) => void) | undefined;
    }
  >();
  const life = { stopping: false };
  /** Read through a call, so a check after an await sees what stop() set meanwhile. */
  const stopped = (): boolean => life.stopping;

  /** What a header would say goes to the hold's `say`. */
  function tell(projectId: ProjectId, text: string): void {
    holds.get(projectId)?.say?.(text);
  }

  function later(fn: () => void, ms: number): void {
    // A real timer on purpose: it paces a real child process, as the gate's own timeout does.
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  }

  function enqueue(projectId: ProjectId, work: () => Promise<void>): Promise<void> {
    const next = (queues.get(projectId) ?? Promise.resolve()).then(work).catch((error: unknown) => {
      log.error({ projectId, err: error }, 'the preview could not be reconciled');
    });
    queues.set(projectId, next);
    return next;
  }

  async function end(projectId: ProjectId): Promise<void> {
    const run = runs.get(projectId);
    if (run === undefined) return;
    runs.delete(projectId);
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
    if (!exited) {
      // A descendant in a group of its own can hold the command's output open, so its exit never
      // comes: the ledger ends the whole tree it saw instead, and nothing waits on it any longer.
      await run.ledger?.end();
      log.warn({ projectId }, 'the preview did not exit in time; its processes were ended');
      return;
    }
    log.info({ projectId }, 'the preview was stopped');
  }

  /**
   * Looks at the address until the preview answers. Past the deadline a starting preview says nothing
   * answers yet; it is looked at all the same, as a slow first build answers late.
   */
  function watchAnswer(projectId: ProjectId, appUrl: string, run: Run, startedAt: number): void {
    later(() => {
      if (runs.get(projectId) !== run || run.abort.signal.aborted) return;
      void answers(appUrl).then((up) => {
        if (runs.get(projectId) !== run || run.abort.signal.aborted) return;
        if (up) {
          log.info({ projectId }, 'the preview answers');
          return;
        }
        if (Date.now() - startedAt > timing.answerWithinMs && !run.said) {
          run.said = true;
          tell(projectId, `The preview runs, but nothing answers at ${appUrl} yet.`);
        }
        watchAnswer(projectId, appUrl, run, startedAt);
      });
    }, timing.probeEveryMs);
  }

  function onExit(projectId: ProjectId, run: Run, result: GateResult | null): void {
    if (runs.get(projectId) !== run) return;
    runs.delete(projectId);
    if (run.abort.signal.aborted || life.stopping) return;
    const now = Date.now();
    const seen = [...(exits.get(projectId) ?? []), now].filter(
      (at) => now - at <= RESTART_WINDOW_MS,
    );
    exits.set(projectId, seen);
    log.warn({ projectId, exitCode: result?.exitCode ?? null }, 'the preview exited');
    if (restartsLeft(seen, now)) {
      later(() => void ensure(projectId), timing.restartAfterMs);
      return;
    }
    gaveUp.set(projectId, run.command);
    log.warn({ projectId }, 'the preview stopped for good');
    const tail = result === null ? '' : tailOf(result.tail);
    tell(
      projectId,
      `The preview stopped: it exited ${String(RESTARTS_IN_WINDOW + 1)} times in 10 minutes.${tail === '' ? '' : `\n${tail}`}`,
    );
  }

  function launch(project: ProjectDto, command: string, appUrl: string): void {
    tell(project.id, 'Starting the preview.');
    const abort = new AbortController();
    let ledger: PreviewLedger | null = null;
    if (deps.ledgers) {
      ledger = openPreviewLedger(deps.ledgers, (failure, error) => {
        log.warn({ projectId: project.id, failure, err: error }, 'the preview ledger failed');
      });
    }
    const held = ledger;
    let settle: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const run: Run = { command, appUrl, abort, done, ledger: held, said: false };
    runs.set(project.id, run);
    log.info({ projectId: project.id }, 'the preview started');
    const finish = async (result: GateResult | null): Promise<void> => {
      await held?.end();
      onExit(project.id, run, result);
      settle();
    };
    deps.gate
      .run({
        // No project id, as the dev login's run: 10db never turns the project's Docker on for it.
        project: {
          repoPath: project.repoPath,
          sandboxLoopback: project.sandboxLoopback,
          sandboxDocker: project.sandboxDocker,
        },
        command,
        logPath: join(deps.dataDir, 'preview', `${project.id}.log`),
        timeoutMs: NO_TIMEOUT_MS,
        env: deps.sessionEnv(),
        rules: deps.rules(project),
        checkouts: deps.checkouts(),
        // The command serves where the project's app address says, and reads that port from PORT.
        appPort: portOf(appUrl),
        signal: abort.signal,
        onSpawn: (pid) => {
          void held?.track(pid);
        },
      })
      .then(finish, (error: unknown) => {
        log.error({ projectId: project.id, err: error }, 'the preview could not run');
        return finish(null);
      });
    watchAnswer(project.id, appUrl, run, Date.now());
  }

  async function reconcile(projectId: ProjectId): Promise<void> {
    if (life.stopping) return;
    let project: ProjectDto | undefined;
    try {
      project = getProject(db, projectId);
    } catch {
      // A project removed since: its preview has nothing to serve.
      project = undefined;
    }
    if (project?.archivedAt) {
      // An archived project's preview stops, and nothing about it is kept: a restore starts afresh.
      const hold = holds.get(projectId);
      if (hold) {
        clearTimeout(hold.timer);
        timers.delete(hold.timer);
        holds.delete(projectId);
      }
      gaveUp.delete(projectId);
      exits.delete(projectId);
      project = undefined;
    }
    const command = project?.previewCommand ?? null;
    const appUrl = project?.appUrl ?? null;
    // The preview runs only while a hold keeps it.
    if (project === undefined || !holds.has(projectId) || command === null || appUrl === null) {
      await end(projectId);
      return;
    }
    const run = runs.get(projectId);
    // The command reads its port from the app address, so a new address is a new run too.
    if (run?.command === command && run.appUrl === appUrl) return;
    if (run) await end(projectId);
    if (gaveUp.has(projectId)) {
      if (gaveUp.get(projectId) === command) return;
      gaveUp.delete(projectId);
      exits.delete(projectId);
    }
    if (!project.sandboxLoopback) {
      tell(
        projectId,
        "The preview needs Allow localhost in Project Settings › Sandbox: the gate's sandbox lets nothing listen without it.",
      );
      return;
    }
    if (await answers(appUrl)) {
      log.info({ projectId }, 'something answers at the app address already');
      return;
    }
    if (stopped()) return;
    launch(project, command, appUrl);
  }

  /**
   * Looks at the address until it answers or the hold's deadline passes. It goes on while the preview is
   * wanted and has not given up, a restart between two runs included; it stops at once when nothing can
   * serve the address.
   */
  async function waitForApp(projectId: ProjectId): Promise<HoldAnswer> {
    let project: ProjectDto;
    try {
      project = getProject(db, projectId);
    } catch {
      return { up: false, why: 'the project is gone' };
    }
    const appUrl = project.appUrl;
    if (appUrl === null) return { up: false, why: 'the project has no app address' };
    const deadline = Date.now() + timing.holdAnswerWithinMs;
    while (!stopped()) {
      if (await answers(appUrl)) return { up: true };
      if (project.previewCommand === null)
        return {
          up: false,
          why: `nothing answers at ${appUrl}, and the project has no preview command to start it`,
        };
      if (!project.sandboxLoopback)
        return {
          up: false,
          why: `nothing answers at ${appUrl}, and the preview needs Allow localhost in Project Settings › Sandbox`,
        };
      if (gaveUp.get(projectId) === project.previewCommand)
        return {
          up: false,
          why: "the preview stopped after exiting repeatedly; Restart Preview in the project's header starts it again",
        };
      if (Date.now() >= deadline)
        return { up: false, why: `nothing answered at ${appUrl} in time` };
      await new Promise<void>((resolve) => {
        // A real timer on purpose, as the other preview timers; not tracked, so a stop never strands this wait.
        setTimeout(resolve, timing.probeEveryMs);
      });
    }
    return { up: false, why: 'the daemon is stopping' };
  }

  function ensure(projectId: ProjectId): Promise<void> {
    return enqueue(projectId, () => reconcile(projectId));
  }

  const projectOf = (event: DaemonEvent): ProjectId | null => {
    const parsed = ProjectId.safeParse(
      event.type === EventType.ProjectChanged ? event.entityId : event.data['projectId'],
    );
    return parsed.success ? parsed.data : null;
  };

  const unsubscribe = deps.bus.subscribe((event) => {
    if (event.type !== EventType.ProjectChanged) return;
    const projectId = projectOf(event);
    if (projectId === null) return;
    void ensure(projectId);
  });

  /** Holds the preview up for the hold's length past now, renewing an earlier hold, and starts it. */
  async function keepUp(
    projectId: ProjectId,
    say: ((line: string) => void) | undefined,
  ): Promise<void> {
    const earlier = holds.get(projectId);
    if (earlier) {
      clearTimeout(earlier.timer);
      timers.delete(earlier.timer);
    }
    const timer = setTimeout(() => {
      timers.delete(timer);
      holds.delete(projectId);
      void ensure(projectId);
    }, timing.holdMs);
    timers.add(timer);
    holds.set(projectId, { timer, say });
    await ensure(projectId);
  }

  return {
    ensure,
    lost(projectId) {
      return keepUp(projectId, holds.get(projectId)?.say);
    },
    async hold(projectId, say) {
      await keepUp(projectId, say);
      return waitForApp(projectId);
    },
    async restart(projectId) {
      await enqueue(projectId, async () => {
        gaveUp.delete(projectId);
        exits.delete(projectId);
        await end(projectId);
      });
      await ensure(projectId);
    },
    async stop() {
      life.stopping = true;
      unsubscribe();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      holds.clear();
      await Promise.all([...runs.keys()].map((projectId) => end(projectId)));
    },
  };
}
