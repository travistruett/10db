import {
  BatchState,
  ConflictError,
  copyStartCommand,
  Delivery,
  InvalidError,
  OnboardingWhy,
  PassCopyState,
  PassCopyStep,
  PassCopyWaitKind,
  PassState,
  VerifyStep,
  type AppAnswer,
  type BatchId,
  type PassDto,
  type PassId,
  type ProjectDto,
} from '@10db/contracts';
import {
  getBatch,
  getPass,
  getPassProgress,
  getProject,
  getTaskKeptWork,
  listLivePasses,
  listPassTasks,
  insertSystemNotice,
  passCopyFacts,
  passOfBatch,
  patchBatch,
  patchPassCopy,
  setPassStart,
  transitionBatch,
  type DbReader,
  type PassCopyPatch,
} from '@10db/db';
import type { CopySetup } from '../copy-setup';
import { existsAsEntry } from '../git';
import { githubRepoOf } from '../github';
import { loginOutputTail, maskedProse } from '../pictures';
import {
  passAppProject,
  preservedPassAppTeardowns,
  readPassApp,
  withDraftFile,
  writePassApp,
  type PassAppRecord,
} from '../project-file';
import type { PassApps, PassAppUp } from '../preview';
import { checkoutOf } from './checkout';
import { networkCall, type DeliveryContext } from './context';
import { workItOutGate, type PassOnboarding } from './work-it-out-gate';
import { teardownRef } from './copy-refs';
import { writeCopy } from './pass-copy-write';
import { retirePassCopy } from './pass-retire';
import { jobKey, JobQueue } from './jobs';
import { removeIfEmptyDirectory } from './worktree-leftover';
import { makeWorktree, type WorktreeMade } from './worktree-cut';
import { madeWorktreeRoot } from './worktree-path';

// A pass runs in its own copy (spec §3, §4.1, §10): the pass's batch's worktree, cut and installed from
// the project's template, then the app, then the joining tasks' saved work, then `ready`.

/** A pass whose copy should stand has no folder: nothing may run for it in Your folder instead. */
export class PassCopyMissingError extends Error {
  override readonly name = 'PassCopyMissingError';
  readonly passId: PassId;
  constructor(passId: PassId) {
    super(
      `The copy of pass ${passId} has no folder, so nothing runs for it in Your folder instead.`,
    );
    this.passId = passId;
  }
}

/**
 * Where a pass's files, index and HEAD live: its batch's worktree, the pass's copy. A pass that never had
 * a copy (no `copy_id`: one opened before copies) runs in the project's own checkout; one that had a copy
 * and has no folder is refused, never run in Your folder.
 */
export function passCheckout(db: DbReader, pass: Pick<PassDto, 'batchId'>): string {
  const batch = getBatch(db, pass.batchId);
  const owner = passOfBatch(db, batch.id);
  if (
    batch.worktreePath === null &&
    owner !== undefined &&
    passCopyFacts(db, owner.id).copyId !== null
  )
    throw new PassCopyMissingError(owner.id);
  return checkoutOf(db, { projectId: batch.projectId, batchId: batch.id });
}

/**
 * Throws (409) for a pass whose copy has not yet been `ready`: nothing of it exists to add a page to, take
 * a page out of or sign off, and only Discard is offered. A pass that never had a copy is exempt.
 */
export function refuseBeforeReady(db: DbReader, pass: Pick<PassDto, 'id' | 'name'>): void {
  const facts = passCopyFacts(db, pass.id);
  if (facts.copyId !== null && !facts.everReady)
    throw new ConflictError(`Pass "${pass.name}" has no copy ready yet; discard it instead`);
}

export type PassCopyCut =
  | { readonly kind: 'cut'; readonly folder: string }
  | {
      readonly kind: 'failed';
      readonly step: typeof PassCopyStep.Cut | typeof PassCopyStep.Install;
      readonly problem: string;
      readonly tail: string;
    }
  | { readonly kind: 'stopped' };

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Cuts the pass's copy at its batch's folder: a branch at the start, a locked worktree on it, seeded and
 * installed from the template. A pull request project fetches its base first and starts at origin's; a
 * stacked pass starts at the pass below's tip as written, and any other at the local base. What an
 * earlier try left at the folder or on the branch is removed first, and a try that fails removes what it
 * made, so it can be made again. Writes the start the copy was cut at; never touches Your folder.
 */
export async function cutPassCopy(
  ctx: DeliveryContext,
  passId: PassId,
  signal: AbortSignal,
): Promise<PassCopyCut> {
  const db = ctx.state.db;
  const pass = getPass(db, passId);
  const batch = getBatch(db, pass.batchId);
  const project = getProject(db, batch.projectId);
  const main = project.repoPath;
  const path = batch.worktreePath;
  const branch = batch.branch;
  if (path === null || branch === null)
    throw new InvalidError(`Pass "${pass.name}" has no folder or branch to cut its copy on`);
  const facts = passCopyFacts(db, passId);
  const pinned = facts.teardownCommand !== null;
  const made: WorktreeMade = { worktree: false, branch: false, teardownRef: false, base: null };
  const log = (error: unknown): void => {
    ctx.logger.warn({ passId, path, err: errorText(error) }, 'could not undo a pass copy cut');
  };
  const failed = (
    step: typeof PassCopyStep.Cut | typeof PassCopyStep.Install,
    why: string,
    tail = '',
  ): PassCopyCut => ({
    kind: 'failed',
    step,
    problem: `10db couldn't make a copy of ${project.name}: ${why}`,
    tail,
  });
  const undo = async (): Promise<void> => {
    if (made.worktree) await ctx.git.removeWorktree(main, path).catch(log);
    if (made.teardownRef) await ctx.git.deleteKeptRef(main, teardownRef(batch.id)).catch(log);
    if (made.branch && made.base)
      await ctx.git.deleteBranchIfAt(main, branch, made.base).catch(log);
  };
  // A function, so the checks after an await are not narrowed away by the one before it.
  const stopped = (): boolean => signal.aborted;
  if (stopped()) return { kind: 'stopped' };
  try {
    const stacked = getPassProgress(db, passId).stackedOn !== null;
    let startPoint = pass.startSha;
    // A pull request project with a GitHub origin starts at origin's base after a fetch; any other starts
    // at the local base, as local delivery does.
    const githubOrigin =
      project.delivery === Delivery.PullRequest &&
      (await ctx.git.remoteUrl(main, 'origin')) !== null &&
      githubRepoOf(await ctx.git.pinnedPushUrl(main)) !== null;
    if (!stacked && githubOrigin) {
      try {
        await ctx.git.fetch(main, batch.baseBranch, networkCall(ctx, signal));
      } catch (error) {
        if (stopped()) return { kind: 'stopped' };
        return failed(
          PassCopyStep.Cut,
          `${batch.baseBranch} couldn't be fetched from origin`,
          loginOutputTail(errorText(error)),
        );
      }
      startPoint = `refs/remotes/origin/${batch.baseBranch}`;
    } else if (!stacked) {
      startPoint = `refs/heads/${batch.baseBranch}`;
    }
    const base = await ctx.git.commitAt(main, startPoint).catch(() => null);
    if (base === null)
      return failed(PassCopyStep.Cut, `${batch.baseBranch} isn't in the repository`);
    const filters = await ctx.git.filtersIn(main, base);
    if (filters.length > 0)
      return failed(PassCopyStep.Cut, 'the repository uses git filters, which copies leave out');
    // What an earlier try left: the worktree, and the branch while nothing is on it past the start.
    await ctx.git.removeWorktree(main, path).catch(log);
    // An empty folder git doesn't list is what a stopped cut left; anything else is not 10db's to remove.
    if (existsAsEntry(path) && !removeIfEmptyDirectory(madeWorktreeRoot(ctx.worktreeRoot), path))
      return failed(PassCopyStep.Cut, 'its folder is taken by something 10db did not make');
    // A copy that never reached `ready` has nothing on its branch, so a try's branch goes whatever the
    // base did since, a force-push included.
    const left = await ctx.git.branchTip(main, branch);
    if (left !== null) await ctx.git.deleteBranchIfAt(main, branch, left);
    if (stopped()) return { kind: 'stopped' };
    const steps = await makeWorktree(ctx, {
      batchId: batch.id,
      project,
      main,
      path,
      branch,
      startPoint: base,
      ownsBranch: true,
      keepTeardownRef: pinned,
      signal,
      made,
      onWay: (way) => {
        ctx.state.write((w) => {
          writeCopy(w, passId, { dependencies: way });
        });
      },
    });
    switch (steps.kind) {
      case 'stopped':
        return { kind: 'stopped' };
      case 'not_started':
      case 'ref_failed':
        await undo();
        return failed(
          PassCopyStep.Cut,
          "git couldn't make its folder",
          loginOutputTail(errorText(steps.error)),
        );
      case 'seed_failed':
        await undo();
        return failed(
          PassCopyStep.Install,
          "the project's installed packages couldn't be copied",
          loginOutputTail(errorText(steps.error)),
        );
      case 'install_failed':
        await undo();
        return failed(
          PassCopyStep.Install,
          steps.installed.timedOut
            ? "the packages didn't finish installing"
            : `the packages didn't install${installCause(steps.installed)}`,
          loginOutputTail(steps.installed.tail),
        );
      case 'made': {
        // A local project with a GitHub origin still opens its record pull request there. A push pin that no
        // longer matches the origin leaves the pass without one; it doesn't fail the copy.
        const repo =
          (await ctx.git.remoteUrl(main, 'origin')) !== null
            ? await ctx.git.pinnedPushUrl(main).then(githubRepoOf, () => null)
            : null;
        ctx.state.write((w) => {
          if (steps.baseSha !== pass.startSha) setPassStart(w, passId, steps.baseSha);
          if (repo !== null) patchBatch(w, batch.id, { repo });
          if (pinned && steps.baseSha !== facts.teardownSha)
            patchPassCopy(w, passId, { teardownSha: steps.baseSha });
        });
        ctx.logger.info({ passId, batchId: batch.id, branch, path }, 'pass copy cut');
        return { kind: 'cut', folder: path };
      }
    }
  } catch (error) {
    await undo();
    if (stopped()) return { kind: 'stopped' };
    return failed(
      PassCopyStep.Cut,
      'something went wrong while making it',
      loginOutputTail(errorText(error)),
    );
  }
}

/** What a pass's copy runs besides its own cut: its app, and the setup of a stack project's. */
export interface PassCopyDeps {
  readonly apps: PassApps;
  /** What a copy found mid-setup by a restart is dropped through; no setup session runs for a copy any more. */
  readonly setup: Pick<CopySetup, 'abandon'>;
  /** What 10db has worked out of the project's app: a pass whose app is not worked out waits on it. */
  readonly onboarding: PassOnboarding;
  /** Asks again the pictures a pass's blocked or waiting app owed (the pictures' own `askAgain`). */
  readonly askAgain?: (passId: PassId) => void;
  /** Stops a retiring pass's queued and running pictures before its copy goes (`PassRetireDeps`). */
  readonly stopCaptures?: (passId: PassId) => Promise<void>;
}

/**
 * Runs `work` as a job in the batch's cut queue and answers what it did. A stop that comes before the job
 * starts answers `stopped` at once, so a Discard never waits behind other cuts of the project.
 */
function inCutQueue<T>(
  ctx: DeliveryContext,
  batchId: BatchId,
  signal: AbortSignal,
  stopped: T,
  waiting: (waits: boolean) => void,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const batch = getBatch(ctx.state.db, batchId);
  waiting(true);
  return new Promise<T>((resolve, reject) => {
    const early = (): void => {
      resolve(stopped);
    };
    signal.addEventListener('abort', early, { once: true });
    ctx.jobs.run(jobKey(batch, JobQueue.Cut), async (jobSignal) => {
      signal.removeEventListener('abort', early);
      waiting(false);
      try {
        if (signal.aborted) {
          resolve(stopped);
          return;
        }
        resolve(await work(AbortSignal.any([signal, jobSignal])));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

/**
 * Gives a pass back the proved draft its copy ran, which only the daemon that started it held. A copy that
 * recorded it ran none gets none. The saved pass-app record pins the exact proved draft and actions.
 */
function giveDraftBack(
  db: DbReader,
  apps: Pick<PassApps, 'useDraft'>,
  pass: Pick<PassDto, 'id' | 'projectId'>,
): void {
  const record = readPassApp(db, pass.id);
  if (record?.state === 'resolved') {
    if (record.draft) apps.useDraft(pass.id, record.actions);
    return;
  }
  if (record?.state === 'waiting') return;
  const legacy = passCopyFacts(db, pass.id).ranDraft;
  if (legacy !== true) return;
  throw new InvalidError(
    `Pass "${getPass(db, pass.id).name}" ran a draft this version cannot recover safely. Try Again to configure its copy.`,
  );
}

function settingsOf(project: ProjectDto) {
  return (
    project.repoFile?.settings ?? {
      appStartCommand: project.appStartCommand,
      devLoginCommand: project.devLoginCommand,
      copyTeardownCommand: project.copyTeardownCommand,
      copiesRunApp: project.copiesRunApp,
    }
  );
}

function passAppIdentity(db: DbReader, passId: PassId) {
  const pass = getPass(db, passId);
  const copyId = passCopyFacts(db, passId).copyId;
  if (copyId === null) throw new InvalidError(`Pass "${pass.name}" has no copy to configure`);
  return {
    version: 1 as const,
    passId,
    copyId,
    startSha: pass.startSha,
    folderUrl: getProject(db, pass.projectId).appUrl,
  };
}

function waitingPassApp(
  db: DbReader,
  passId: PassId,
): Extract<PassAppRecord, { state: 'waiting' }> {
  return {
    ...passAppIdentity(db, passId),
    state: 'waiting',
    teardowns: preservedPassAppTeardowns(db, passId),
  };
}

function resolvedPassApp(
  db: DbReader,
  passId: PassId,
  project: ProjectDto,
  draft: boolean,
): Extract<PassAppRecord, { state: 'resolved' }> {
  const earlier = readPassApp(db, passId);
  const command = project.copyTeardownCommand?.trim() ?? '';
  const current = command === '' ? [] : [{ sha: getPass(db, passId).startSha, command }];
  const teardowns = [
    ...(earlier?.teardowns ?? []),
    ...current.filter(
      (next) =>
        earlier === null ||
        !earlier.teardowns.some((kept) => kept.sha === next.sha && kept.command === next.command),
    ),
  ];
  return {
    ...passAppIdentity(db, passId),
    state: 'resolved',
    draft,
    actions: project.repoFile?.actions ?? {},
    copy: project.repoFile?.copy ?? null,
    settings: settingsOf(project),
    teardowns,
  };
}

/**
 * Runs the pass's copy from its recorded state to `ready` or `failed`; safe to repeat. Each state is
 * written before its step acts, so a restart goes on from it: `making` cuts (again, from scratch, while
 * the batch is still CUTTING), `starting` runs the app, `setting_up` the setup, and `putting_back` only
 * the put-back, which is safe to repeat. Only the cut runs in a queue; the app and the setup run outside
 * every delivery queue, so a long start holds no one's cut or ship.
 */
export async function preparePassCopy(
  ctx: DeliveryContext,
  deps: PassCopyDeps,
  passId: PassId,
  signal: AbortSignal,
  answer?: AppAnswer,
): Promise<void> {
  const db = ctx.state.db;
  const read = (): PassDto => getPass(db, passId);
  const set = (patch: PassCopyPatch): void => {
    ctx.state.write((w) => {
      writeCopy(w, passId, patch);
    });
  };
  const fail = (
    step: PassCopyStep,
    problem: string,
    tried: readonly string[],
    tail: string,
  ): void => {
    set({ state: PassCopyState.Failed, failedStep: step, problem, tried, tail, wait: null });
    ctx.logger.warn({ passId, step, problem }, 'pass copy failed');
  };
  /** A start that failed: at the 10db.json setup action run before the app, or at the app itself. */
  const failStart = (up: Extract<PassAppUp, { up: false }>): void => {
    const step = up.setupAction === true ? PassCopyStep.SetupAction : PassCopyStep.App;
    fail(step, up.problem, up.tried, up.tail);
  };
  const live = (): boolean => !signal.aborted && read().state === PassState.Open;
  let state = read().copy.state;
  if (!live()) return;
  // A restart can come between the app's start and the end of the put-back, and the check follows it.
  if (state === PassCopyState.PuttingBack) {
    try {
      giveDraftBack(db, deps.apps, read());
    } catch (error) {
      fail(PassCopyStep.App, errorText(error), [], '');
      return;
    }
  }

  if (state === PassCopyState.Making) {
    if (getBatch(db, read().batchId).state === BatchState.Cutting) {
      const cut = await inCutQueue<PassCopyCut>(
        ctx,
        read().batchId,
        signal,
        { kind: 'stopped' },
        (waits) => {
          set({
            wait: waits
              ? { kind: PassCopyWaitKind.CutQueue, since: ctx.clock.now().toISOString(), ask: null }
              : null,
          });
        },
        (s) => cutPassCopy(ctx, passId, s),
      );
      if (!live() || cut.kind === 'stopped') return;
      if (cut.kind === 'failed') {
        fail(cut.step, cut.problem, [], cut.tail);
        return;
      }
      ctx.state.write((w) => {
        transitionBatch(w, read().batchId, { to: BatchState.Open, reason: 'pass copy cut' });
      });
    }
    state = PassCopyState.Starting;
  }

  // The app waits on Work It Out: a project that isn't worked out opens its pass for page edits at once, and
  // the pass picks its app up when the proof is in. A setup session never runs for a pass.
  const waits = { forWorkItOut: readPassApp(db, passId)?.state === 'waiting' };
  const waitForWorkItOut = (run: boolean): void => {
    waits.forWorkItOut = true;
    state = PassCopyState.PuttingBack;
    ctx.state.write((w) => {
      writePassApp(w, passId, waitingPassApp(w.tx, passId));
      writeCopy(w, passId, { state: PassCopyState.PuttingBack });
    });
    if (!run) return;
    try {
      deps.onboarding.start(read().projectId, OnboardingWhy.Pass, { repair: true });
    } catch (error) {
      ctx.logger.warn({ passId, err: errorText(error) }, 'work it out was not started for a pass');
    }
  };

  if (state === PassCopyState.Starting) {
    set({ state: PassCopyState.Starting, problem: null, tail: null, wait: null });
    const saved = getProject(db, read().projectId);
    const recorded = readPassApp(db, passId);
    let effective: ProjectDto | null = null;
    let terminalNoApp = false;
    if (recorded?.state === 'resolved') {
      effective = passAppProject(db, passId, saved);
      deps.apps.useDraft(passId, recorded.draft ? recorded.actions : null);
      terminalNoApp = effective.appUrl === null && copyStartCommand(effective) === null;
    } else {
      const gate = workItOutGate(deps.onboarding, saved);
      if (gate.kind === 'wait') waitForWorkItOut(gate.run);
      else {
        const resolvedEffective =
          gate.kind === 'draft' ? withDraftFile(saved, gate.file, gate.profile) : saved;
        effective = resolvedEffective;
        terminalNoApp = gate.kind === 'no_app';
        // The app choice and its cleanup are pinned together before either has side effects.
        ctx.state.write((w) => {
          writePassApp(
            w,
            passId,
            resolvedPassApp(w.tx, passId, resolvedEffective, gate.kind === 'draft'),
          );
          writeCopy(w, passId, {
            ranDraft: gate.kind === 'draft',
            teardownCommand: resolvedEffective.copyTeardownCommand,
            teardownSha: getPass(w.tx, passId).startSha,
          });
        });
        deps.apps.useDraft(passId, gate.kind === 'draft' ? gate.file : null);
      }
    }
    if (effective !== null) {
      // The app runtime already enforces the project's loopback switch. Surface its existing actionable
      // wait before any setup or start, including a file-only copy command with no folder app address.
      if (
        !effective.sandboxLoopback &&
        (effective.appUrl !== null || copyStartCommand(effective) !== null)
      ) {
        set({
          state: PassCopyState.NeedsLocalhost,
          problem: null,
          tail: null,
          wait: {
            kind: PassCopyWaitKind.Localhost,
            since: ctx.clock.now().toISOString(),
            ask: null,
          },
        });
        ctx.logger.info({ passId }, 'pass copy waits for Allow localhost');
        return;
      }
      if (terminalNoApp) state = PassCopyState.PuttingBack;
      else {
        const up = await deps.apps.ensure(passId, signal, answer);
        if (!live()) return;
        if (up.up) {
          if (up.appUrl !== null) set({ appUrl: up.appUrl });
          state = PassCopyState.PuttingBack;
        } else if (up.ask !== undefined) {
          // The start does not fit in memory: the copy waits, with the ask, for the builder's answer.
          return;
        } else if (up.stack) {
          waitForWorkItOut(true);
        } else {
          failStart(up);
          return;
        }
      }
    }
  }

  // A copy a restart found at the setup: its session is dropped and the copy put back to its start.
  if (state === PassCopyState.SettingUp) {
    await deps.setup.abandon(passId, signal);
    if (!live()) return;
    waitForWorkItOut(true);
  }

  if (state === PassCopyState.PuttingBack) {
    set({ state: PassCopyState.PuttingBack });
    const folder = passCheckout(db, read());
    for (const task of listPassTasks(db, passId)) {
      // A Discard that came meanwhile stops the put-back: what it applied stays with the task.
      if (!live()) return;
      if (getTaskKeptWork(db, task.id) === null) continue;
      // The pass is open either way, so a put-back that fails is logged, not thrown.
      try {
        const put = await ctx.putBack({ repo: folder, taskId: task.id });
        ctx.logger.info(
          { passId, taskId: task.id, applied: put.applied, left: put.left },
          'saved work put back',
        );
      } catch (error) {
        ctx.logger.warn(
          { passId, taskId: task.id, err: errorText(error) },
          'saved work not put back',
        );
        ctx.state.write((w) => {
          insertSystemNotice(
            w,
            task.id,
            `10db could not restore this page's saved work because something unexpected went wrong. The saved work is still kept; use Try Again before starting another turn.`,
          );
        });
      }
    }
    if (!live()) return;
    set({
      state: PassCopyState.Ready,
      failedStep: null,
      problem: null,
      tried: [],
      tail: null,
      verdict: null,
      wait: waits.forWorkItOut
        ? { kind: PassCopyWaitKind.WorkItOut, since: ctx.clock.now().toISOString(), ask: null }
        : null,
    });
    ctx.logger.info({ passId, waits: waits.forWorkItOut }, 'pass copy ready');
    ctx.onWorkQueued();
    // Ready means the app answers; what lies after it (the sign-in, the first page) is found and said,
    // and leaves the copy ready whatever it finds. A copy whose app waits on Work It Out has none yet.
    if (!waits.forWorkItOut) await deps.apps.verify(passId, signal);
    // A run that ended after the gate was read, while the copy was being put back, has nothing to wake the wait.
    else await pickUpPassCopy(ctx, deps, passId, signal);
  }
}

/**
 * A ready copy whose app waited on Work It Out picks it up once 10db has worked it out: a proved draft that
 * changes only 10db.json is used at once, a worked-out project starts as usual (from the effective file), and a
 * run that found no app clears the wait. Anything else leaves the copy waiting. The app is checked after it
 * starts, and the pictures the wait held back are asked again; a project with no app and no app address has
 * nothing to check, so its verdict is left as it is.
 */
export async function pickUpPassCopy(
  ctx: DeliveryContext,
  deps: Pick<PassCopyDeps, 'apps' | 'onboarding' | 'askAgain'>,
  passId: PassId,
  signal: AbortSignal,
): Promise<void> {
  const db = ctx.state.db;
  const live = (): boolean => !signal.aborted && getPass(db, passId).state === PassState.Open;
  const waiting = (): boolean => {
    const { copy } = getPass(db, passId);
    return copy.state === PassCopyState.Ready && copy.wait?.kind === PassCopyWaitKind.WorkItOut;
  };
  if (!live() || !waiting()) return;
  const project = getProject(db, getPass(db, passId).projectId);
  const gate = workItOutGate(deps.onboarding, project);
  if (gate.kind === 'wait') return;
  const effective =
    gate.kind === 'draft' ? withDraftFile(project, gate.file, gate.profile) : project;
  deps.apps.useDraft(passId, gate.kind === 'draft' ? gate.file : null);
  const nothingToCheck = gate.kind === 'no_app' && project.appUrl === null;
  // One write, so a restart finds the wait still there or knows which file the copy runs from.
  ctx.state.write((w) => {
    writePassApp(w, passId, resolvedPassApp(w.tx, passId, effective, gate.kind === 'draft'));
    writeCopy(w, passId, {
      wait: null,
      ranDraft: gate.kind === 'draft',
      teardownCommand: effective.copyTeardownCommand,
      teardownSha: getPass(w.tx, passId).startSha,
      verdict: nothingToCheck
        ? {
            failed: null,
            problem: null,
            exitCode: null,
            tail: '',
            route: null,
            elapsedMs: 0,
            sha: getPass(w.tx, passId).startSha,
            at: ctx.clock.now().toISOString(),
          }
        : null,
    });
  });
  if (nothingToCheck) return;
  await deps.apps.verify(passId, signal);
  if (live()) deps.askAgain?.(passId);
}

/**
 * Checks the app of a copy that is ready again: starts it when it is down, then runs the steps after it.
 * An `answer` replies to the memory ask the copy shows. Every exit leaves a verdict, or the ask.
 */
export async function verifyPassCopy(
  ctx: DeliveryContext,
  deps: Pick<PassCopyDeps, 'apps'>,
  passId: PassId,
  signal: AbortSignal,
  answer?: AppAnswer,
): Promise<void> {
  const live = (): boolean =>
    !signal.aborted && getPass(ctx.state.db, passId).state === PassState.Open;
  if (!live()) return;
  ctx.state.write((w) => {
    writeCopy(w, passId, { verdict: null });
  });
  // A wait for the builder's answer about memory is the app's: it asks and leaves no verdict.
  if (answer !== undefined) {
    const up = await deps.apps.ensure(passId, signal, answer);
    if (!live()) return;
    if (!up.up) {
      // Another ask is the header's to show; any other answer (Cancel, a start that failed) is the verdict.
      if (up.ask !== undefined) return;
      ctx.state.write((w) => {
        writeCopy(w, passId, {
          verdict: {
            failed: VerifyStep.AppStart,
            problem: maskedProse(up.problem),
            exitCode: null,
            tail: loginOutputTail(up.tail),
            route: null,
            elapsedMs: 0,
            sha: null,
            at: ctx.clock.now().toISOString(),
          },
          wait: null,
        });
      });
      return;
    }
  }
  await deps.apps.verify(passId, signal);
}

/** The runs of passes' copies in this daemon, so a Discard or a shutdown can stop one. */
export interface PassCopyRuns {
  /** Queues `preparePassCopy` from the recorded state and answers at once; a run going already stays. */
  start(passId: PassId, answer?: AppAnswer): void;
  /** Checks the app of a ready copy again (starting it when it is down); a run going already stays. */
  verify(passId: PassId, answer?: AppAnswer): void;
  /** Picks up the app of a copy that waits on Work It Out, if it can now; a run going already stays. */
  pickUp(passId: PassId): void;
  /** Try Again on a copy waiting on Work It Out: retries a failed run, or starts one that repairs. */
  workItOut(passId: PassId): void;
  /** Whether a run of the pass's copy goes now. */
  active(passId: PassId): boolean;
  /** Ends the run that waits for memory and goes on with the builder's answer. */
  answer(passId: PassId, answer: AppAnswer): void;
  /** Stops the pass's run, if there is one, and waits until it has ended. */
  stop(passId: PassId): Promise<void>;
  /**
   * Stops the pass's run and takes its copy away: the folder and the worktree, then `gone`. A copy that
   * can't be removed stays `retiring` with the card that says why.
   */
  retire(passId: PassId): Promise<void>;
  /** Signals every run to stop; a shutdown does not wait for them. */
  stopAll(): void;
}

export function createPassCopyRuns(ctx: DeliveryContext, deps: PassCopyDeps): PassCopyRuns {
  const running = new Map<PassId, { controller: AbortController; done: Promise<void> }>();
  /** A run that threw leaves its copy `failed` at the step it was on, so Try Again is offered. */
  const failRun = (passId: PassId, error: unknown): void => {
    try {
      const pass = getPass(ctx.state.db, passId);
      if (pass.state !== PassState.Open) return;
      const at = pass.copy.state;
      const step =
        at === PassCopyState.Making
          ? PassCopyStep.Cut
          : at === PassCopyState.SettingUp
            ? PassCopyStep.Setup
            : at === PassCopyState.Starting || at === PassCopyState.PuttingBack
              ? PassCopyStep.App
              : null;
      if (step === null) return;
      ctx.state.write((w) => {
        writeCopy(w, passId, {
          state: PassCopyState.Failed,
          failedStep: step,
          problem: `10db couldn't make a copy of ${getProject(ctx.state.db, pass.projectId).name}: something went wrong while making it`,
          tried: [],
          tail: loginOutputTail(errorText(error)),
        });
      });
    } catch (writeError) {
      ctx.logger.error({ passId, err: errorText(writeError) }, 'pass copy failure not recorded');
    }
  };
  const stop = async (passId: PassId): Promise<void> => {
    const run = running.get(passId);
    if (run === undefined) return;
    run.controller.abort();
    await run.done;
  };
  const launch = (passId: PassId, work: (signal: AbortSignal) => Promise<void>): void => {
    if (running.has(passId)) return;
    const controller = new AbortController();
    const done = work(controller.signal)
      .catch((error: unknown) => {
        ctx.logger.error({ passId, err: errorText(error) }, 'pass copy run failed');
        // A step that rejects because the run was stopped (shutdown, Discard) is not a failure: the
        // copy keeps its state and a restart goes on from it.
        if (!controller.signal.aborted) failRun(passId, error);
      })
      .finally(() => {
        running.delete(passId);
      });
    running.set(passId, { controller, done });
  };
  const runs: PassCopyRuns = {
    start(passId, answer) {
      launch(passId, (signal) => preparePassCopy(ctx, deps, passId, signal, answer));
    },
    verify(passId, answer) {
      launch(passId, (signal) => verifyPassCopy(ctx, deps, passId, signal, answer));
    },
    pickUp(passId) {
      launch(passId, (signal) => pickUpPassCopy(ctx, deps, passId, signal));
    },
    workItOut(passId) {
      const { projectId } = getPass(ctx.state.db, passId);
      // A run that failed after a file change did not repair; from the pass it always does.
      deps.onboarding.start(projectId, OnboardingWhy.Pass, { repair: true });
    },
    active: (passId) => running.has(passId),
    answer(passId, answer) {
      stop(passId)
        .then(() => {
          const pass = getPass(ctx.state.db, passId);
          if (pass.state !== PassState.Open) return;
          if (pass.copy.state === PassCopyState.Ready) runs.verify(passId, answer);
          else runs.start(passId, answer);
        })
        .catch((error: unknown) => {
          ctx.logger.error({ passId, err: errorText(error) }, 'pass copy answer failed');
          try {
            ctx.state.write((w) => {
              writeCopy(w, passId, {
                verdict: {
                  failed: VerifyStep.Picture,
                  problem: maskedProse(`The check stopped: ${errorText(error)}`),
                  exitCode: null,
                  tail: '',
                  route: null,
                  elapsedMs: 0,
                  sha: null,
                  at: ctx.clock.now().toISOString(),
                },
                wait: null,
              });
            });
          } catch (writeError) {
            ctx.logger.error(
              { passId, err: errorText(writeError) },
              'pass copy failure not recorded',
            );
          }
        });
    },
    stop,
    async retire(passId) {
      await stop(passId);
      await retirePassCopy(
        ctx,
        { apps: deps.apps, ...(deps.stopCaptures ? { stopCaptures: deps.stopCaptures } : {}) },
        passId,
        new AbortController().signal,
      );
    },
    stopAll() {
      for (const run of running.values()) run.controller.abort();
    },
  };
  return runs;
}

/**
 * A pass whose copy was ready has no app running after a restart: each starts again, keeping its port when
 * free, and its sign-in and first page are checked again. A copy whose app waits on Work It Out is checked only
 * once it can pick its app up.
 */
export function resumeReadyPasses(
  db: DbReader,
  deps: {
    readonly apps: Pick<PassApps, 'useDraft'>;
    readonly runs: Pick<PassCopyRuns, 'pickUp' | 'verify'>;
    readonly onboarding: Pick<PassOnboarding, 'passDraft'>;
    readonly onInvalid?: (passId: PassId, problem: string) => void;
  },
): void {
  for (const pass of listLivePasses(db)) {
    if (pass.copy.state !== PassCopyState.Ready) continue;
    if (pass.copy.wait?.kind === PassCopyWaitKind.WorkItOut) {
      deps.runs.pickUp(pass.id);
      continue;
    }
    try {
      giveDraftBack(db, deps.apps, pass);
    } catch (error) {
      deps.onInvalid?.(pass.id, errorText(error));
      continue;
    }
    deps.runs.verify(pass.id);
  }
}

/**
 * Try Again, by where the copy is:
 * - failed, or waiting at Allow localhost (which must be on by then): made again from the step that failed;
 * - starting, waiting for the builder's answer about memory: goes on with `answer`;
 * - ready with its pictures blocked, or its app waiting for memory: checked again, which is 409 while a
 *   check runs.
 * Anything else is refused (409).
 */
export function retryPassCopy(
  ctx: DeliveryContext,
  runs: PassCopyRuns,
  passId: PassId,
  answer?: AppAnswer,
): void {
  const pass = getPass(ctx.state.db, passId);
  if (pass.state !== PassState.Open) throw new ConflictError("This pass's copy is not open");
  const { state, wait, verdict } = pass.copy;
  // A start waiting for memory is answered: the run that waits ends and goes on with the answer.
  if (runs.active(passId) && wait?.kind === PassCopyWaitKind.Memory && answer !== undefined) {
    runs.answer(passId, answer);
    return;
  }
  if (runs.active(passId)) throw new ConflictError("This pass's copy is being checked");
  const unsafeConfiguration = (() => {
    try {
      return (
        readPassApp(ctx.state.db, passId) === null &&
        passCopyFacts(ctx.state.db, passId).ranDraft === true
      );
    } catch {
      return true;
    }
  })();
  // A legacy or damaged pin cannot be checked safely. Try Again explicitly replaces it, while the waiting
  // record retains every cleanup obligation that can still be proved to belong to this copy.
  if (state === PassCopyState.Ready && unsafeConfiguration) {
    ctx.state.write((w) => {
      writePassApp(w, passId, waitingPassApp(w.tx, passId));
      writeCopy(w, passId, {
        state: PassCopyState.Starting,
        verdict: null,
        wait: null,
        problem: null,
        tail: null,
      });
    });
    runs.start(passId);
    return;
  }
  // A copy whose app waits on Work It Out has no setup session to run: 10db's own run goes again.
  if (state === PassCopyState.Ready && wait?.kind === PassCopyWaitKind.WorkItOut) {
    runs.workItOut(passId);
    return;
  }
  if (state === PassCopyState.Ready && (verdict?.failed != null || wait?.ask != null)) {
    runs.verify(passId, answer);
    return;
  }
  if (state === PassCopyState.Starting && wait?.ask != null) {
    runs.start(passId, answer);
    return;
  }
  const waiting = state === PassCopyState.NeedsLocalhost;
  if (state !== PassCopyState.Failed && !waiting)
    throw new ConflictError("This pass's copy is not waiting for Try Again");
  if (waiting && !getProject(ctx.state.db, pass.projectId).sandboxLoopback)
    throw new ConflictError("Allow localhost is still off for this pass's project");
  // The 10db.json setup action runs as the app's start does, so a copy that failed at it starts there
  // again; so does one that failed at a setup session of an earlier release, whose app now waits on
  // Work It Out instead.
  const again =
    waiting ||
    pass.copy.failedStep === PassCopyStep.App ||
    pass.copy.failedStep === PassCopyStep.SetupAction ||
    pass.copy.failedStep === PassCopyStep.Setup
      ? PassCopyState.Starting
      : PassCopyState.Making;
  ctx.state.write((w) => {
    if (
      state === PassCopyState.Failed &&
      (pass.copy.failedStep === PassCopyStep.App ||
        pass.copy.failedStep === PassCopyStep.SetupAction ||
        pass.copy.failedStep === PassCopyStep.Setup)
    )
      writePassApp(w, passId, waitingPassApp(w.tx, passId));
    writeCopy(w, passId, {
      state: again,
      failedStep: null,
      tried: [],
      wait: null,
      problem: null,
      tail: null,
    });
  });
  runs.start(passId);
}

/** Why an install failed, when its output says so: a clause for the failure sentence, or nothing. */
function installCause(installed: {
  readonly tail: string;
  readonly unmetPnpmPin?: string;
}): string {
  const lockfileTrouble = installed.tail.includes("doesn't match the value found in the lockfile");
  // A pin whose major is not installed is the cause only when the install complained of the lockfile,
  // which is what another major's pnpm does; any other failure is its own.
  if (installed.unmetPnpmPin !== undefined && lockfileTrouble)
    return `: the project pins pnpm@${installed.unmetPnpmPin}, which isn't installed on this Mac`;
  if (installed.tail.includes('pnpmfileChecksum'))
    return ": the lockfile was made with a pnpmfile that doesn't match the one in the project";
  if (lockfileTrouble) return ": the lockfile's pnpm settings don't match the project's";
  return '';
}
