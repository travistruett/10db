import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  AppUrl,
  ReviewGenerationState,
  ReviewLinkState,
  reviewShellOrigin,
  type PermissionRuleDto,
  type ProjectDto,
  type ReviewLinkId,
} from '@10db/contracts';
import {
  getProject,
  getReviewLink,
  listReviewGenerations,
  listUnendedReviewLinks,
  setReviewGeneration,
  type ReviewGenerationPatch,
  type ReviewGenerationRow,
  type ReviewLinkRow,
} from '@10db/db';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import { pnpmPackageDirs, type DeliveryContext } from '../delivery';
import type { StateStore } from '../events';
import {
  existsAsEntry,
  reviewWorktreeLock,
  UNLISTED_WORKTREE,
  WorktreeNotOursError,
  type Git,
} from '../git';
import type { Logger } from '../log';
import { loginOutputTail, parseLoginUrl } from '../pictures';
import {
  openPreviewLedger,
  restartsLeft,
  type PreviewLedger,
  type PreviewLedgers,
} from '../preview';
import { systemProcessTable } from '../sandbox';
import type { GateResult, GateRunner } from '../verify';
import {
  bindCheck,
  strayLine,
  systemBootedAt,
  systemListeningSockets,
  type BindCheckDeps,
} from './bind-check';
import { routeHealth, signInCookies } from './guest-http';
import { GuestPhase, guestRun, logTail } from './guest-run';
import { reviewRef } from './review-commit';

// Review loop spec §2.5 (`review-preview/`), §3.5 (Budget, Promotion) and
// `2026-11-27-10db-review-links-design.md` §5.4: a generation's worktree at its review commit, its
// build, and its server on a loopback port, under the gate's sandbox through `guest-run.ts`. One build runs at a time on the Mac. A server that exits is
// started again within `preview/restart-budget.ts`'s budget; past it, or once the bind check fails,
// the generation is lost and its link (`review-links/`) breaks it.

export type GuestOutcome =
  | { ok: true; port: number; host: string; cookies: readonly string[] }
  | { ok: false; reason: string; tail: string };

export interface GuestPreview {
  /** One build at a time on the Mac. Resolves once the server answers and passes the bind check, or fails. */
  build(input: {
    linkId: ReviewLinkId;
    generation: number;
    reviewSha: string;
  }): Promise<GuestOutcome>;
  /** Aborts a running build and waits for it, stops the server, runs teardown, removes the worktree and
   *  the review ref. Safe to repeat. */
  end(linkId: ReviewLinkId, generation: number): Promise<void>;
  /** The server is gone past its restart budget, or bound beyond loopback. */
  onLost(listener: (linkId: ReviewLinkId, generation: number, why: string) => void): () => void;
  /** At the daemon's start: ends what the ledger names, then starts each Live generation's server again. */
  resume(): Promise<void>;
  /** Aborts a running build and waits for it; ends every server. */
  stop(): Promise<void>;
}

/**
 * Create's disk floor: twice one generation's worktree with its install, which measured about 1.5 GB
 * by `du` on 10db's own UI (an upper bound: APFS clones `node_modules` from pnpm's store), rounded up.
 * @public
 */
export const GUEST_DISK_FLOOR_BYTES = 3 * 1024 ** 3;

/** How long a started server has to answer the link's route below 500. */
const HEALTHY_WITHIN_MS = 60_000;
/** How often a starting server's route is looked at. */
const PROBE_EVERY_MS = 1_000;
/** How often a serving server's sockets are read. */
const BIND_EVERY_MS = 30_000;
/** How long a server has to exit after SIGTERM before its group is killed. */
const TERM_GRACE_MS = 3_000;
/** How long a killed server's run may take to settle before the ledger ends what it saw instead. */
const KILL_WAIT_MS = 10_000;
/** The pause before a server that exited is started again. */
const RESTART_AFTER_MS = 2_000;

export interface GuestPreviewDeps {
  readonly state: StateStore;
  readonly git: Pick<Git, 'addDetachedWorktree' | 'removeWorktree' | 'deleteKeptRef'>;
  /** The unslotted gate runner. */
  readonly gate: GateRunner;
  /** A worktree's install: its `node_modules` cloned from the copy template for its lockfile, else installed. */
  readonly dependencies: DeliveryContext['dependencies'];
  readonly worktreeRoot: string;
  readonly dataDir: string;
  /** Paces the bind check. */
  readonly clock: Clock;
  readonly sessionEnv: () => Readonly<Record<string, string>>;
  readonly rules: (
    project: ProjectDto,
  ) => readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  readonly checkouts: () => readonly string[];
  readonly logger: Logger;
  /** Where each command's processes are remembered for a later start to reap; null keeps none. */
  readonly ledgers: PreviewLedgers | null;
  /** The bind check's readings; the machine's by default. */
  readonly bind?: BindCheckDeps;
  /**
   * Told each time a server serves again after a restart or the daemon's start: its port may have
   * moved and its sign-in gave new cookies, so the door's table follows it.
   */
  readonly onMoved?: (linkId: ReviewLinkId, generation: number) => void;
  /** The connected router's address, which gives the guest's shell origin; null when unconnected. */
  readonly routerAddress: () => string | null;
}

interface Server {
  readonly port: number;
  /** Kills the server's group. */
  readonly abort: AbortController;
  /** Settles once the start command's run ended and its ledger let go. */
  readonly done: Promise<GateResult | null>;
  readonly ledger: PreviewLedger | null;
  readonly logPath: string;
  leader: number | null;
  /** Set when 10db stops it, so its exit is no crash. */
  stopping: boolean;
}

interface Generation {
  readonly linkId: ReviewLinkId;
  readonly number: number;
  /** The build's and the sign-ins' commands: `end` and `stop` abort them. */
  readonly abort: AbortController;
  building: Promise<GuestOutcome> | null;
  /** Set once the build's turn came and it went ahead: an end then waits for it. */
  started: boolean;
  server: Server | null;
  /** True once its server has served: an exit is then restarted. */
  serving: boolean;
  exits: number[];
  /** The bind check's line for strays, epoch ms (`strayLine`). */
  since: number | null;
  bindTimer: Timer | null;
  ending: Promise<void> | null;
  /** A loss in flight: an end waits for it, so no worktree is removed under its teardown. */
  losing: Promise<void> | null;
  /** True once a loss ran the teardown and no server started since: an end needn't run it again. */
  tornDown: boolean;
  /** The teardown command in flight: a second caller joins it. */
  teardown: Promise<void> | null;
}

/** The line for strays a daemon of this boot set, in the generation's log folder. */
const KeptLine = z.object({ since: z.number().int().positive() });

interface Context {
  readonly link: ReviewLinkRow;
  readonly project: ProjectDto;
}

/** What a server that serves answers with. */
interface Served {
  readonly port: number;
  readonly host: string;
  readonly cookies: readonly string[];
}

/** A failure; `aborted` marks one an `end` or `stop` caused, which leaves its worktree to them. */
interface Failure {
  readonly ok: false;
  readonly reason: string;
  readonly tail: string;
  readonly aborted?: true;
}
type Step<T> = { readonly ok: true; readonly value: T } | Failure;

const failed = (reason: string, tail = ''): Failure => ({ ok: false, reason, tail });
const STOPPED: Failure = {
  ok: false,
  reason: 'The guest build was stopped.',
  tail: '',
  aborted: true,
};
const outcomeOf = (failure: Failure): GuestOutcome => ({
  ok: false,
  reason: failure.reason,
  tail: failure.tail,
});

const keyOf = (linkId: ReviewLinkId, generation: number): string =>
  `${linkId}/${String(generation)}`;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** No loopback port could be bound. */
class NoFreePortError extends Error {
  override readonly name = 'NoFreePortError';
}

/** A loopback port nothing listens on: `preferred` when it is free. */
function freePort(preferred: number | null): Promise<number> {
  const tryPort = (port: number): Promise<number | null> =>
    new Promise((resolve) => {
      const server = createServer();
      server.once('error', () => {
        resolve(null);
      });
      server.listen(port, '127.0.0.1', () => {
        const address = server.address();
        const taken = typeof address === 'object' && address !== null ? address.port : null;
        server.close(() => {
          resolve(taken);
        });
      });
    });
  return (async () => {
    if (preferred !== null) {
      const again = await tryPort(preferred);
      if (again !== null) return again;
    }
    const port = await tryPort(0);
    if (port === null) throw new NoFreePortError('No loopback port is free');
    return port;
  })();
}

const realTimer = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    // A real timer on purpose: it paces a real child process, as the gate's own timeout does.
    setTimeout(resolve, ms);
  });

/** Whether the run settled within `ms`. */
async function settledWithin(done: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = await Promise.race([
    done.then(() => true),
    new Promise<boolean>((resolve) => {
      // A real timer on purpose: it bounds a real child process.
      timer = setTimeout(() => {
        resolve(false);
      }, ms);
    }),
  ]);
  clearTimeout(timer);
  return settled;
}

function buildProblem(result: GateResult): string | null {
  if (result.aborted) return STOPPED.reason;
  if (result.dockerRefused === true)
    return 'The guest build needs Docker: turn on Docker in the project’s guest settings.';
  if (result.timedOut) return 'The guest build did not finish in 20 minutes.';
  if (result.exitCode !== 0) return `The guest build failed (exit ${String(result.exitCode)}).`;
  return null;
}

export function createGuestPreview(deps: GuestPreviewDeps): GuestPreview {
  /** The link's shell origin as the router serves it, so a loopback router's scheme and port match. */
  function shellOriginOf(ctx: Context): string {
    const address = deps.routerAddress();
    return address === null
      ? `https://${ctx.link.hostname}`
      : reviewShellOrigin(address, ctx.link.hostname);
  }

  const log = deps.logger;
  const bindDeps = deps.bind ?? { table: systemProcessTable, sockets: systemListeningSockets };
  const generations = new Map<string, Generation>();
  const listeners = new Set<(linkId: ReviewLinkId, generation: number, why: string) => void>();
  /** One build at a time on the Mac: each waits for the one before. */
  let queue: Promise<unknown> = Promise.resolve();
  const life = { stopping: false };
  /** Read through a call, so a check after an await sees what `stop` set meanwhile. */
  const stopped = (): boolean => life.stopping;
  /** Settles once a links module listens for lost generations, and once the daemon stops. */
  const listening = Promise.withResolvers<undefined>();
  const stopping = Promise.withResolvers<undefined>();

  function generationOf(linkId: ReviewLinkId, number: number): Generation {
    const key = keyOf(linkId, number);
    const known = generations.get(key);
    if (known) return known;
    const made: Generation = {
      linkId,
      number,
      abort: new AbortController(),
      building: null,
      started: false,
      server: null,
      serving: false,
      exits: [],
      since: null,
      bindTimer: null,
      ending: null,
      losing: null,
      tornDown: false,
      teardown: null,
    };
    generations.set(key, made);
    return made;
  }

  function contextOf(linkId: ReviewLinkId): Context | null {
    const link = getReviewLink(deps.state.db, linkId);
    if (link === null) return null;
    try {
      return { link, project: getProject(deps.state.db, link.projectId) };
    } catch {
      return null;
    }
  }

  /** Writes the generation's row; false once it has ended, which nothing undoes. */
  function write(gen: Generation, patch: ReviewGenerationPatch): boolean {
    try {
      return deps.state.write((ctx) => setReviewGeneration(ctx, gen.linkId, gen.number, patch));
    } catch (error) {
      log.warn({ linkId: gen.linkId, generation: gen.number, err: error }, 'no guest row to write');
      return false;
    }
  }

  const logDir = (gen: Generation): string =>
    join(deps.dataDir, 'review-preview', gen.linkId, String(gen.number));

  /** `<worktree root>/review/<link>/<number>`, its parent made and named by its real path. */
  function worktreeOf(gen: Generation): string {
    const parent = join(deps.worktreeRoot, 'review', gen.linkId);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    return join(realpathSync(parent), String(gen.number));
  }

  function openLedger(gen: Generation): PreviewLedger | null {
    if (deps.ledgers === null) return null;
    return openPreviewLedger(deps.ledgers, (failure, error) => {
      log.warn(
        { linkId: gen.linkId, generation: gen.number, failure, err: error },
        'a guest command ledger failed',
      );
    });
  }

  /** One guest command that runs to its end, its group in a ledger while it runs. */
  async function runOnce(
    gen: Generation,
    ctx: Context,
    phase: GuestPhase,
    command: string,
    worktree: string,
    port: number | null,
    logPath: string,
    signal: AbortSignal,
  ): Promise<GateResult> {
    const ledger = openLedger(gen);
    try {
      return await guestRun({
        gate: deps.gate,
        phase,
        command,
        worktree,
        docker: ctx.link.commands.docker,
        projectRules: deps.rules(ctx.project),
        env: deps.sessionEnv(),
        linkId: gen.linkId,
        generation: gen.number,
        shellOrigin: shellOriginOf(ctx),
        port,
        logPath,
        checkouts: deps.checkouts(),
        signal,
        onSpawn: (pid) => {
          void ledger?.track(pid);
        },
        endStuck: () => ledger?.end() ?? Promise.resolve(),
      });
    } finally {
      await ledger?.end();
    }
  }

  /** Ends a server: SIGTERM to its group, its kill 3 s on, and past that the ledger ends what it saw. */
  async function stopServer(gen: Generation): Promise<void> {
    const server = gen.server;
    if (server === null) return;
    gen.server = null;
    server.stopping = true;
    if (server.leader !== null) {
      try {
        process.kill(-server.leader, 'SIGTERM');
      } catch {
        // ESRCH: the group has exited.
      }
    }
    if (await settledWithin(server.done, TERM_GRACE_MS)) return;
    server.abort.abort();
    if (await settledWithin(server.done, KILL_WAIT_MS)) return;
    // A process that left the group can hold the command's output open, so its run never settles.
    await server.ledger?.end();
    log.warn(
      { linkId: gen.linkId, generation: gen.number },
      'the guest server did not exit in time; its processes were ended',
    );
  }

  function cancelBindCheck(gen: Generation): void {
    gen.bindTimer?.cancel();
    gen.bindTimer = null;
  }

  function emitLost(linkId: ReviewLinkId, number: number, why: string): void {
    log.warn({ linkId, generation: number, why }, 'a guest server was lost');
    for (const listener of listeners) {
      try {
        listener(linkId, number, why);
      } catch (error) {
        log.error({ linkId, generation: number, err: error }, 'a guest-lost listener failed');
      }
    }
  }

  /**
   * The generation stops serving: its server is ended and its worktree kept, for its link to decide.
   * With Docker on the teardown runs too: a container outlives the group and would keep the port.
   */
  function lose(gen: Generation, why: string): Promise<void> {
    const losing = loseSteps(gen, why).finally(() => {
      if (gen.losing === losing) gen.losing = null;
    });
    gen.losing = losing;
    return losing;
  }

  async function loseSteps(gen: Generation, why: string): Promise<void> {
    gen.serving = false;
    cancelBindCheck(gen);
    try {
      await stopServer(gen);
      const ctx = contextOf(gen.linkId);
      const worktree = rowOf(gen)?.worktree ?? null;
      const teardown = ctx?.link.commands.teardown ?? null;
      if (ctx?.link.commands.docker === true && teardown !== null && worktree !== null) {
        await runTeardown(gen, ctx, teardown, worktree);
        gen.tornDown = true;
      }
    } catch (error) {
      log.warn(
        { linkId: gen.linkId, generation: gen.number, err: error },
        'a lost guest left work',
      );
    }
    emitLost(gen.linkId, gen.number, why);
  }

  function rowOf(gen: Generation): ReviewGenerationRow | undefined {
    return listReviewGenerations(deps.state.db, gen.linkId).find(
      (candidate) => candidate.number === gen.number,
    );
  }

  /**
   * The generation's line for strays: when its row was made, read once and kept across restarts. At the
   * daemon's start `resumedLine` may set a later one.
   */
  function sinceOf(gen: Generation): number {
    if (gen.since === null) {
      const made = Date.parse(rowOf(gen)?.createdAt ?? '');
      // A row with no readable time: the earliest the daemon knows of it, now.
      gen.since = Number.isNaN(made) ? Date.now() : made;
    }
    return gen.since;
  }

  function armBindCheck(gen: Generation): void {
    cancelBindCheck(gen);
    gen.bindTimer = deps.clock.setTimeout(() => {
      gen.bindTimer = null;
      const server = gen.server;
      const leader = server?.leader ?? null;
      if (server === null || leader === null || gen.ending !== null || stopped()) return;
      void (async () => {
        const ctx = contextOf(gen.linkId);
        const verdict = await bindCheck(bindDeps, {
          leader,
          port: server.port,
          since: sinceOf(gen),
          docker: ctx?.link.commands.docker ?? false,
        });
        if (gen.server !== server || gen.ending !== null || stopped()) return;
        if (verdict.ok) armBindCheck(gen);
        else await lose(gen, verdict.why);
      })();
    }, BIND_EVERY_MS);
  }

  /** Starts the start command on `port` in the worktree; its exit while serving is restarted. */
  function launch(gen: Generation, ctx: Context, worktree: string, port: number): Server {
    const abort = new AbortController();
    const ledger = openLedger(gen);
    const logPath = join(logDir(gen), 'start.log');
    let settle: (result: GateResult | null) => void = () => undefined;
    const done = new Promise<GateResult | null>((resolve) => {
      settle = resolve;
    });
    const server: Server = {
      port,
      abort,
      done,
      ledger,
      logPath,
      leader: null,
      stopping: false,
    };
    gen.server = server;
    gen.tornDown = false;
    const finish = async (result: GateResult | null): Promise<void> => {
      await ledger?.end();
      settle(result);
      if (gen.server === server) gen.server = null;
      if (server.stopping || !gen.serving || gen.ending !== null || stopped()) return;
      log.warn(
        { linkId: gen.linkId, generation: gen.number, exitCode: result?.exitCode ?? null },
        'the guest server exited',
      );
      void restart(gen, 'The guest server exited.');
    };
    guestRun({
      gate: deps.gate,
      phase: GuestPhase.Start,
      command: ctx.link.commands.start,
      worktree,
      docker: ctx.link.commands.docker,
      projectRules: [],
      env: deps.sessionEnv(),
      linkId: gen.linkId,
      generation: gen.number,
      shellOrigin: shellOriginOf(ctx),
      port,
      logPath,
      checkouts: deps.checkouts(),
      signal: abort.signal,
      onSpawn: (pid) => {
        server.leader = pid;
        void ledger?.track(pid);
      },
      endStuck: () => ledger?.end() ?? Promise.resolve(),
    }).then(finish, (error: unknown) => {
      log.error(
        { linkId: gen.linkId, generation: gen.number, err: error },
        'the guest server could not run',
      );
      return finish(null);
    });
    return server;
  }

  /** Looks at the link's route until it answers below 500, the server exits, or 60 s pass. */
  async function healthy(gen: Generation, ctx: Context, server: Server): Promise<string | null> {
    const deadline = Date.now() + HEALTHY_WITHIN_MS;
    const run = { exited: false };
    void server.done.then(() => {
      run.exited = true;
    });
    while (!gen.abort.signal.aborted && !stopped()) {
      const answer = await routeHealth({
        port: server.port,
        route: ctx.link.route,
        framingApp: ctx.link.adapter.framing === 'app',
        shellOrigin: shellOriginOf(ctx),
      });
      if (answer !== null) return answer.problem;
      if (run.exited) return 'The guest server exited before it answered.';
      if (Date.now() >= deadline)
        return `The guest server did not answer ${ctx.link.route} below 500 within 60 seconds.`;
      await realTimer(PROBE_EVERY_MS);
    }
    return STOPPED.reason;
  }

  /** The sign-in command, run while the server serves; its output names the address that signs in. */
  async function signIn(
    gen: Generation,
    ctx: Context,
    worktree: string,
    port: number,
  ): Promise<Step<readonly string[]>> {
    const command = ctx.link.commands.login;
    if (command === null) return { ok: true, value: [] };
    const appUrl = AppUrl.parse(`http://127.0.0.1:${String(port)}`);
    const dir = logDir(gen);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Its output holds a sign-in token: the log is made 0600 before the command writes it, and removed once read.
    const logPath = join(dir, `login-${String(Date.now())}.log`);
    closeSync(openSync(logPath, 'wx', 0o600));
    let address: string | null;
    let printed: string;
    try {
      const result = await runOnce(
        gen,
        ctx,
        GuestPhase.Login,
        command,
        worktree,
        port,
        logPath,
        gen.abort.signal,
      );
      if (result.aborted) return STOPPED;
      if (result.exitCode !== 0)
        return failed(
          result.timedOut
            ? 'The guest sign-in command did not finish in 60 seconds.'
            : `The guest sign-in command failed (exit ${String(result.exitCode)}).`,
          loginOutputTail(result.tail),
        );
      printed = readFileSync(logPath, 'utf8');
      address = parseLoginUrl(appUrl, printed);
    } finally {
      rmSync(logPath, { force: true });
    }
    if (address === null)
      return failed(
        `The guest sign-in command printed no address on ${appUrl}.`,
        loginOutputTail(printed),
      );
    const cookies = await signInCookies(port, address);
    if (!cookies.ok) return failed(cookies.why);
    return { ok: true, value: cookies.cookies };
  }

  /**
   * Steps 3 to 5: a free port (the last one when it is still free), the start command, the health
   * check, the bind check and the sign-in, the row written at each. A failure ends the server.
   */
  async function serve(
    gen: Generation,
    ctx: Context,
    worktree: string,
    lastPort: number | null,
  ): Promise<Step<Served>> {
    try {
      return await serveSteps(gen, ctx, worktree, lastPort);
    } catch (error) {
      log.warn(
        { linkId: gen.linkId, generation: gen.number, err: error },
        'the guest server failed',
      );
      await stopServer(gen).catch(() => undefined);
      return failed(`The guest server could not be started: ${messageOf(error)}`);
    }
  }

  async function serveSteps(
    gen: Generation,
    ctx: Context,
    worktree: string,
    lastPort: number | null,
  ): Promise<Step<Served>> {
    if (gen.abort.signal.aborted || stopped()) return STOPPED;
    const port = await freePort(lastPort);
    const host = `127.0.0.1:${String(port)}`;
    if (!write(gen, { port, host, cookies: [] })) return failed('The link has ended.');
    mkdirSync(logDir(gen), { recursive: true, mode: 0o700 });
    const server = launch(gen, ctx, worktree, port);
    const fail = async (step: Failure): Promise<Failure> => {
      const tail = step.tail === '' ? logTail(server.logPath) : step.tail;
      await stopServer(gen);
      return { ...step, tail };
    };
    const problem = await healthy(gen, ctx, server);
    if (problem === STOPPED.reason) return fail(STOPPED);
    if (problem !== null) return fail(failed(problem));
    if (server.leader === null) return fail(failed('The guest server never started.'));
    const verdict = await bindCheck(bindDeps, {
      leader: server.leader,
      port,
      since: sinceOf(gen),
      docker: ctx.link.commands.docker,
    });
    if (!verdict.ok) return fail(failed(verdict.why));
    const signedIn = await signIn(gen, ctx, worktree, port);
    if (!signedIn.ok) return fail(signedIn);
    if (!write(gen, { cookies: [...signedIn.value] })) return fail(failed('The link has ended.'));
    gen.serving = true;
    armBindCheck(gen);
    return { ok: true, value: { port, host, cookies: signedIn.value } };
  }

  /** An exit while serving: started again within the budget, each failed try an exit of its own. */
  async function restart(gen: Generation, firstWhy: string): Promise<void> {
    try {
      await restartSteps(gen, firstWhy);
    } catch (error) {
      log.warn({ linkId: gen.linkId, generation: gen.number, err: error }, 'no guest restart');
      await lose(gen, `The guest server could not be started again: ${messageOf(error)}`);
    }
  }

  async function restartSteps(gen: Generation, firstWhy: string): Promise<void> {
    let why = firstWhy;
    for (;;) {
      if (gen.ending !== null || stopped()) return;
      const now = deps.clock.now().getTime();
      gen.exits = [...gen.exits, now].slice(-10);
      if (!restartsLeft(gen.exits, now)) {
        await lose(gen, `${why} It exited 4 times in 10 minutes.`);
        return;
      }
      await realTimer(RESTART_AFTER_MS);
      const ctx = contextOf(gen.linkId);
      const row = rowOf(gen);
      if (ctx === null || row === undefined || row.worktree === null) {
        await lose(gen, 'The guest worktree is gone.');
        return;
      }
      gen.serving = false;
      const served = await serve(gen, ctx, row.worktree, row.port);
      if (served.ok) {
        // Every restart signs in again: the door's table needs its cookies, and its port when it moved.
        deps.onMoved?.(gen.linkId, gen.number);
        log.info({ linkId: gen.linkId, generation: gen.number }, 'the guest server was restarted');
        return;
      }
      if (served.aborted === true) return;
      why = served.reason;
    }
  }

  /** Removes the generation's worktree, and what an interrupted earlier try left at its path. */
  async function removeWorktree(ctx: Context, path: string): Promise<void> {
    try {
      await deps.git.removeWorktree(ctx.project.repoPath, path);
    } catch (error) {
      // A folder git lists no worktree for is what a daemon that died while adding one left: ours alone.
      // Any other refusal stands.
      if (!(error instanceof WorktreeNotOursError && error.why === UNLISTED_WORKTREE)) throw error;
      if (!existsAsEntry(path)) throw error;
      await rm(path, { recursive: true, force: true });
    }
  }

  /** Steps 1 to 6. */
  async function buildSteps(gen: Generation, reviewSha: string): Promise<GuestOutcome> {
    if (gen.abort.signal.aborted || stopped()) return outcomeOf(STOPPED);
    gen.started = true;
    const ctx = contextOf(gen.linkId);
    if (ctx === null) return outcomeOf(failed('The link is gone.'));
    const worktree = worktreeOf(gen);
    const signal = gen.abort.signal;
    if (!write(gen, { state: ReviewGenerationState.Building, reviewSha, worktree }))
      return outcomeOf(failed('The link has ended.'));
    const steps = async (): Promise<Step<Served>> => {
      try {
        await removeWorktree(ctx, worktree);
        await deps.git.addDetachedWorktree({
          repo: ctx.project.repoPath,
          path: worktree,
          commit: reviewSha,
          lockReason: reviewWorktreeLock(gen.linkId),
        });
      } catch (error) {
        log.warn({ linkId: gen.linkId, generation: gen.number, err: error }, 'no guest worktree');
        return failed(
          `The guest worktree could not be made: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      for (const packageDir of pnpmPackageDirs(worktree)) {
        const installed = await deps.dependencies.refresh({
          owner: { kind: 'review', id: gen.linkId },
          project: ctx.project,
          path: worktree,
          signal,
          // Nothing is seeded from Your folder: the worktree holds the review commit alone.
          seeded: false,
          packageDir,
        });
        if (installed.kind === 'aborted') return STOPPED;
        if (installed.kind === 'failed')
          return failed(
            `The guest worktree's install failed (exit ${String(installed.exitCode)}).`,
            installed.tail,
          );
      }
      mkdirSync(logDir(gen), { recursive: true, mode: 0o700 });
      const built = await runOnce(
        gen,
        ctx,
        GuestPhase.Build,
        ctx.link.commands.build,
        worktree,
        null,
        join(logDir(gen), 'build.log'),
        signal,
      );
      const problem = buildProblem(built);
      if (built.aborted) return STOPPED;
      if (problem !== null) return failed(problem, built.tail);
      if (!write(gen, { builtAt: deps.state.now() })) return failed('The link has ended.');
      return serve(gen, ctx, worktree, null);
    };
    let result: Step<Served>;
    try {
      result = await steps();
    } catch (error) {
      log.warn(
        { linkId: gen.linkId, generation: gen.number, err: error },
        'the guest build failed',
      );
      result = failed(`The guest build could not run: ${messageOf(error)}`);
    }
    if (result.ok) return { ok: true, ...result.value };
    // A stop or an end leaves the worktree to the end, or to the next build at the daemon's start.
    if (result.aborted !== true) {
      await stopServer(gen);
      try {
        await removeWorktree(ctx, worktree);
        write(gen, { worktree: null });
      } catch (error) {
        log.warn(
          { linkId: gen.linkId, generation: gen.number, err: error },
          'a failed guest build left its worktree',
        );
      }
    }
    return outcomeOf(result);
  }

  async function endSteps(gen: Generation): Promise<void> {
    gen.abort.abort();
    if (gen.building !== null) await gen.building;
    if (gen.losing !== null) await gen.losing;
    gen.serving = false;
    cancelBindCheck(gen);
    await stopServer(gen);
    const ctx = contextOf(gen.linkId);
    if (ctx === null) {
      generations.delete(keyOf(gen.linkId, gen.number));
      return;
    }
    const row = listReviewGenerations(deps.state.db, gen.linkId).find(
      (candidate) => candidate.number === gen.number,
    );
    const worktree = row?.worktree ?? null;
    if (worktree !== null && existsAsEntry(worktree)) {
      const teardown = ctx.link.commands.teardown;
      if (teardown !== null && !gen.tornDown) await runTeardown(gen, ctx, teardown, worktree);
      await removeWorktree(ctx, worktree);
    }
    if (worktree !== null) write(gen, { worktree: null });
    await deps.git.deleteKeptRef(ctx.project.repoPath, reviewRef(gen.linkId, gen.number));
    await rm(logDir(gen), { recursive: true, force: true });
    write(gen, { state: ReviewGenerationState.Ended, endedAt: deps.state.now() });
    generations.delete(keyOf(gen.linkId, gen.number));
  }

  /** The teardown command; one already running is joined, never started beside it. */
  function runTeardown(
    gen: Generation,
    ctx: Context,
    command: string,
    worktree: string,
  ): Promise<void> {
    if (gen.teardown === null) {
      const running = teardownSteps(gen, ctx, command, worktree).finally(() => {
        if (gen.teardown === running) gen.teardown = null;
      });
      gen.teardown = running;
    }
    return gen.teardown;
  }

  /** The teardown command, 2 minutes at most; a failure is logged and passed over. */
  async function teardownSteps(
    gen: Generation,
    ctx: Context,
    command: string,
    worktree: string,
  ): Promise<void> {
    mkdirSync(logDir(gen), { recursive: true, mode: 0o700 });
    try {
      const result = await runOnce(
        gen,
        ctx,
        GuestPhase.Teardown,
        command,
        worktree,
        null,
        join(logDir(gen), 'teardown.log'),
        new AbortController().signal,
      );
      if (result.exitCode !== 0)
        log.warn(
          { linkId: gen.linkId, generation: gen.number, exitCode: result.exitCode },
          'the guest teardown failed',
        );
    } catch (error) {
      log.warn(
        { linkId: gen.linkId, generation: gen.number, err: error },
        'the guest teardown could not run',
      );
    }
  }

  /**
   * The line for strays of a generation whose server starts again at the daemon's start, at `launchedAt`
   * (before its teardown and serve): `strayLine`, its line kept in the log folder for a later daemon of
   * this boot. A boot time or kept line that can't be read keeps the row's line, which spares less.
   */
  async function resumedLine(gen: Generation, launchedAt: number): Promise<number> {
    const madeAt = sinceOf(gen);
    const path = join(logDir(gen), 'stray-line.json');
    let bootedAt: number;
    let kept: number | null = null;
    try {
      bootedAt = await (bindDeps.bootedAt ?? systemBootedAt)();
      if (madeAt >= bootedAt) return madeAt;
      if (existsSync(path)) kept = KeptLine.parse(JSON.parse(readFileSync(path, 'utf8'))).since;
    } catch (error) {
      log.warn(
        { linkId: gen.linkId, generation: gen.number, err: error },
        'the guest line for strays could not be read; the row keeps it',
      );
      return madeAt;
    }
    const line = strayLine({ madeAt, bootedAt, kept, launchedAt });
    if (line !== kept) {
      mkdirSync(logDir(gen), { recursive: true, mode: 0o700 });
      writeFileSync(path, JSON.stringify({ since: line }), { mode: 0o600 });
    }
    return line;
  }

  /** One generation at the daemon's start: Building is Queued again; a Live one's server starts again. */
  async function resumeOne(link: ReviewLinkRow, row: ReviewGenerationRow): Promise<void> {
    const launchedAt = Date.now();
    const gen = generationOf(link.id, row.number);
    if (row.state === ReviewGenerationState.Building) {
      write(gen, { state: ReviewGenerationState.Queued, port: null, host: null, cookies: [] });
      return;
    }
    if (row.state !== ReviewGenerationState.Live) return;
    if (link.state !== ReviewLinkState.Creating && link.state !== ReviewLinkState.Ready) return;
    const ctx = contextOf(link.id);
    if (ctx === null || row.worktree === null || !existsAsEntry(row.worktree)) {
      emitLost(link.id, row.number, 'The guest worktree is gone.');
      return;
    }
    gen.since = await resumedLine(gen, launchedAt);
    // A container outlives its group: the teardown drops it before the server starts again.
    if (link.commands.docker && link.commands.teardown !== null)
      await runTeardown(gen, ctx, link.commands.teardown, row.worktree);
    const served = await serve(gen, ctx, row.worktree, row.port);
    if (!served.ok) {
      if (served.aborted !== true) await lose(gen, served.reason);
      return;
    }
    // It signed in again: the door's table needs its cookies, and its port when it moved.
    deps.onMoved?.(link.id, row.number);
  }

  /** Removes the sign-in logs a stopped daemon left: they hold sign-in tokens. */
  function sweepLoginLogs(): void {
    const root = join(deps.dataDir, 'review-preview');
    if (!existsSync(root)) return;
    for (const link of readdirSync(root, { withFileTypes: true })) {
      if (!link.isDirectory()) continue;
      for (const number of readdirSync(join(root, link.name), { withFileTypes: true })) {
        if (!number.isDirectory()) continue;
        const dir = join(root, link.name, number.name);
        for (const name of readdirSync(dir))
          if (/^login-\d+\.log$/.test(name)) rmSync(join(dir, name), { force: true });
      }
    }
  }

  return {
    build(input) {
      const gen = generationOf(input.linkId, input.generation);
      if (gen.ending !== null || stopped()) return Promise.resolve(outcomeOf(STOPPED));
      // Each build waits its own turn: until it comes, an end needn't wait for it.
      gen.started = false;
      const run = queue
        .then(() => buildSteps(gen, input.reviewSha))
        .catch((error: unknown): GuestOutcome => {
          log.error(
            { linkId: gen.linkId, generation: gen.number, err: error },
            'the guest build failed',
          );
          return outcomeOf(failed(error instanceof Error ? error.message : String(error)));
        });
      queue = run;
      // A build still waiting its turn answers at once when it is aborted: an end doesn't wait out another link's.
      const signal = gen.abort.signal;
      const settled = Promise.race([
        run,
        new Promise<GuestOutcome>((resolve) => {
          if (signal.aborted) resolve(outcomeOf(STOPPED));
          else
            signal.addEventListener(
              'abort',
              () => {
                if (!gen.started) resolve(outcomeOf(STOPPED));
              },
              { once: true },
            );
        }),
      ]);
      gen.building = settled;
      void settled.then(() => {
        if (gen.building === settled) gen.building = null;
      });
      return settled;
    },
    end(linkId, number) {
      const gen = generationOf(linkId, number);
      gen.ending ??= endSteps(gen).catch((error: unknown) => {
        // Not ended: the next end, the link's tick, tries every step again.
        gen.ending = null;
        throw error;
      });
      return gen.ending;
    },
    onLost(listener) {
      listeners.add(listener);
      listening.resolve(undefined);
      return () => {
        listeners.delete(listener);
      };
    },
    async resume() {
      // The daemon's start has already reaped every ledger an earlier daemon left (the lane ledger
      // sweep), so no old server or command runs; what remains is the rows and the sign-in logs.
      try {
        sweepLoginLogs();
      } catch (error) {
        log.warn({ err: error }, 'the guest sign-in logs could not all be removed');
      }
      // A lost generation is told to the links, so nothing is resumed before they listen.
      await Promise.race([listening.promise, stopping.promise]);
      for (const link of listUnendedReviewLinks(deps.state.db)) {
        for (const row of listReviewGenerations(deps.state.db, link.id)) {
          if (stopped()) return;
          try {
            await resumeOne(link, row);
          } catch (error) {
            log.warn({ linkId: link.id, generation: row.number, err: error }, 'no guest resume');
            emitLost(
              link.id,
              row.number,
              `The guest server could not start again: ${messageOf(error)}`,
            );
          }
        }
      }
    },
    async stop() {
      life.stopping = true;
      stopping.resolve(undefined);
      const all = [...generations.values()];
      for (const gen of all) {
        gen.abort.abort();
        cancelBindCheck(gen);
      }
      await Promise.all(all.map((gen) => gen.building ?? Promise.resolve()));
      await Promise.all(all.map((gen) => stopServer(gen)));
    },
  };
}
