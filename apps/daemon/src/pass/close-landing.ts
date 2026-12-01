import {
  BatchState,
  DomainError,
  EventType,
  InvalidError,
  PassLandStep,
  PassLandWait,
  PassNoticeKind,
  PassState,
  type PassDto,
  type PassId,
} from '@10db/contracts';
import {
  clearPassNotice,
  getBatch,
  getPass,
  getPassLanding,
  getProject,
  listPassTasks,
  reopenClosingPass,
  rewindSharedLanded,
  setPassLanding,
  setPassNotice,
  transitionBatch,
  type PassLanding,
  type WriteContext,
} from '@10db/db';
import {
  attributeFolderEdits,
  generatedFor,
  passCheckout,
  raiseWaitCard,
  withdrawWaitCards,
} from '../delivery';
import type { Promotion } from '../git';
import { pageMatcher, passBranch, type PassWorkDeps } from './kept-work';

// Workbench-in-a-copy spec §6.4: where nothing can merge, Close lands the pass the way a local copy
// lands (`delivery/copy-landing.ts`): the base is merged into the pass branch in the copy, the gate runs
// on that tip there, and Your folder takes it by `Git.promoteFastForward`, bound to the base it
// expected and the tip it gates, never writing over the builder's edits. The loop's state is on the
// pass (`land_*`), each sub-step written before it acts, since a close step is never recorded below
// the last. A wait writes itself and ends the job; the minute timer queues the close again.

/** The header notice that says why a close is stuck or waiting, cleared once it goes on. */
export const CLOSE_NOTICE = 'close';

const BASE_STILL_MS = 10 * 60_000;
const INDEX_RETRY_MS = 30_000;
/** The fourth race with the base waits instead of merging again. */
const MAX_RACES = 3;
const MAX_ROUNDS = 8;

/** The landing went round `MAX_ROUNDS` times without ending in a wait, a reopen or a landing. */
export class PassLandingNotSettledError extends DomainError {
  override readonly name = 'PassLandingNotSettledError';
  constructor(passId: PassId) {
    super('conflict', `The landing of pass ${passId} did not settle`);
  }
}

/** The landing stopped the close and says what is in Your folder; Continue Close looks again. */
export class PassLandingStoppedError extends DomainError {
  override readonly name = 'PassLandingStoppedError';
  constructor(message: string) {
    super('conflict', message);
  }
}

/** What a pass's landing needs of its close: the pass while it is closing, and the gate on a tip. */
export interface LandingHooks {
  /** The pass; throws when it is no longer closing. */
  readonly closing: () => PassDto;
  /** Whether the project has a gate command: the landed tip is gated before Your folder takes it. */
  readonly gates: boolean;
  /**
   * The close's own gate already ran on the tip a landing finds the base in (the gate in the copy,
   * after the base came in); a gate run before the base came in (a scratch worktree) does not count.
   */
  readonly gatedAtClose: boolean;
  /** Gates the pass's tip `sha` in the copy; a failure reopens the pass and answers `reopened`. */
  readonly gate: (sha: string) => Promise<'passed' | 'reopened'>;
}

export interface LandingDeps extends PassWorkDeps {
  /** After the base took the pass: its migrations and the dependency change its range brought. */
  readonly afterLanding?:
    | ((
        passId: PassId,
        range: { readonly from: string; readonly to: string },
        signal: AbortSignal,
      ) => Promise<void>)
    | undefined;
}

export type Landed = 'landed' | 'waiting' | 'reopened';

/** The pass's reopen, in the caller's write: back to `OPEN` with no close step and no landing. */
export function reopenClosing(ctx: WriteContext, pass: PassDto, then: () => void): void {
  if (!reopenClosingPass(ctx, pass.id)) return;
  // A change chosen Drop was passed over at step 2 and its take-out has not dropped it: it lands with
  // the next sign-off or close that needs it.
  rewindSharedLanded(ctx, pass.id);
  const batch = getBatch(ctx.tx, pass.batchId);
  if (batch.state === BatchState.Shipping)
    transitionBatch(ctx, batch.id, { to: BatchState.Failed, reason: 'the close did not land' });
  if (getBatch(ctx.tx, batch.id).state === BatchState.Failed)
    transitionBatch(ctx, batch.id, { to: BatchState.Open, reason: 'the pass is open again' });
  clearPassNotice(ctx, pass.id, CLOSE_NOTICE);
  then();
}

const list = (paths: readonly string[]): string =>
  paths.length <= 6
    ? paths.join(', ')
    : `${paths.slice(0, 6).join(', ')} and ${String(paths.length - 6)} more`;

/** Brings the base into the pass branch in the copy (step 3 and the landing's `merging`). */
export async function mergeBaseIn(
  deps: LandingDeps,
  hooks: Pick<LandingHooks, 'closing'>,
  signal: AbortSignal,
): Promise<'in' | 'reopened'> {
  const db = deps.state.db;
  const pass = hooks.closing();
  const project = getProject(db, pass.projectId);
  const copy = passCheckout(db, pass);
  const branch = passBranch(db, pass);
  const base = project.baseBranch;
  const t = await deps.git.branchTip(project.repoPath, base);
  if (t === null) throw new InvalidError(`${base} is not in the repository`);
  if (await deps.git.isAncestor(copy, t, `refs/heads/${branch}`)) return 'in';
  if (signal.aborted) return 'in';
  const generated = await generatedFor(deps.git, project, copy, [`refs/heads/${branch}`, t]);
  const merged = await deps.git.mergeIntoBranch({
    repo: copy,
    branch,
    from: t,
    message: `Merge ${base} into ${branch}`,
    // A generated directory can't be regenerated while a pass closes, so its conflicts stop the merge.
    resolve: { generated, generatedHeld: 'a pass cannot regenerate files while it closes' },
  });
  switch (merged.kind) {
    case 'up_to_date':
    case 'merged':
      return 'in';
    case 'blocked':
      throw new PassLandingStoppedError(
        `The pass's copy has uncommitted changes where ${base} is merged in: ${list([...merged.changed, ...merged.kept])}`,
      );
    case 'conflict': {
      const files = merged.paths;
      // Ask Agent to Fix goes to the page that owns most of the files.
      const owners = listPassTasks(db, pass.id).map((task) => {
        const owns = pageMatcher(db, project, task, pass.id);
        return { title: task.title, count: files.filter(owns).length };
      });
      const top = owners.sort((a, b) => b.count - a.count)[0];
      const owner = top !== undefined && top.count > 0 ? ` ${top.title} owns most of them.` : '';
      deps.state.write((ctx) => {
        reopenClosing(ctx, pass, () => {
          setPassNotice(ctx, pass.id, {
            id: 'close-conflict',
            kind: PassNoticeKind.GateFailed,
            text: `${base} changed files this pass changed too, and they do not merge: ${list(files)}.${owner} The pass is open again; ask an agent to bring ${base} in and fix them, then close it again.`,
            sendable: true,
            cardId: null,
            at: ctx.now,
          });
        });
      });
      return 'reopened';
    }
  }
}

function emitChanged(ctx: WriteContext, pass: PassDto): void {
  ctx.emit({
    type: EventType.PassChanged,
    entityType: 'pass',
    entityId: pass.id,
    data: { projectId: pass.projectId },
  });
}

/**
 * Runs or resumes step 7's landing for a pass whose close reached it: from the recorded `land_*`, or from
 * the beginning. Answers `landed` once Your folder holds the pass, `waiting` when it ended in a wait
 * (the notice says what for), `reopened` when a conflict or the gate reopened the pass.
 */
export async function landLocally(
  deps: LandingDeps,
  passId: PassId,
  hooks: LandingHooks,
  signal: AbortSignal,
): Promise<Landed> {
  const db = deps.state.db;
  const later = (ms: number): string => new Date(deps.clock.now().getTime() + ms).toISOString();

  const write = (landing: PassLanding): void => {
    const wrote = deps.state.write((ctx) => {
      const pass = getPass(ctx.tx, passId);
      if (pass.state !== PassState.Closing) return false;
      setPassLanding(ctx, passId, landing);
      emitChanged(ctx, pass);
      return true;
    });
    if (!wrote) hooks.closing();
  };
  const live = (
    step: PassLandStep,
    base: string,
    candidate: string,
    attempt: number,
  ): PassLanding => ({
    step,
    base,
    candidate,
    attempt,
    wait: null,
    waitDetail: [],
    retryAt: null,
  });

  const release = (pass: PassDto): void => {
    deps.state.write((ctx) => {
      clearPassNotice(ctx, passId, CLOSE_NOTICE);
    });
    withdrawWaitCards(deps, pass.projectId, pass.batchId);
  };

  /** The landing ended in a reopen: no wait card of it stays. */
  const reopened = (pass: PassDto): 'reopened' => {
    withdrawWaitCards(deps, pass.projectId, pass.batchId);
    return 'reopened';
  };

  const waits = (
    pass: PassDto,
    landing: PassLanding,
    wait: PassLandWait,
    detail: readonly string[],
    retryAt: string | null,
    card = true,
    step: PassLandStep = PassLandStep.Promoting,
  ): Landed => {
    const base = getProject(db, pass.projectId).baseBranch;
    write({ ...landing, step, wait, waitDetail: detail, retryAt });
    withdrawWaitCards(deps, pass.projectId, pass.batchId, wait);
    const said = ((): string => {
      switch (wait) {
        case PassLandWait.FolderOffBase:
          return `Your folder is on ${detail[0] ?? 'another branch'}, not ${base}. The close lands on ${base} only, and goes on by itself once Your folder is back on it.`;
        case PassLandWait.EditsInTheWay:
          return `Your folder has uncommitted changes where the close writes: ${list(detail)}. Commit, stash or discard them, or use Save and Clear on its Inbox card, and the close goes on by itself.`;
        case PassLandWait.IndexLocked:
          return "Another git command holds Your folder's index. The close tries again shortly.";
        case PassLandWait.BaseMoving:
          return `${base} keeps moving; the close waits for it to be still for 10 minutes.`;
      }
    })();
    deps.state.write((ctx) => {
      setPassNotice(ctx, passId, {
        id: CLOSE_NOTICE,
        kind: PassNoticeKind.Close,
        text: `The close is waiting to land in Your folder. ${said} Continue Close looks again now.`,
        sendable: false,
        cardId: null,
        at: ctx.now,
      });
    });
    if (card && wait === PassLandWait.EditsInTheWay)
      raiseWaitCard(
        deps.inbox,
        getBatch(db, pass.batchId),
        wait,
        detail,
        attributeFolderEdits(db, getProject(db, pass.projectId), detail),
      );
    return 'waiting';
  };

  /** A promotion is over: Your folder holds the pass; its migrations and dependencies are told. */
  const landed = async (pass: PassDto, from: string, to: string): Promise<Landed> => {
    release(pass);
    await deps.afterLanding?.(passId, { from, to }, signal);
    return 'landed';
  };

  const interrupted = (paths: readonly string[], ref: string | null): never => {
    const base = getProject(db, getPass(db, passId).projectId).baseBranch;
    throw new PassLandingStoppedError(
      `10db was writing ${base} into Your folder when something stopped it, and Your folder is not in a state 10db can finish or undo by itself${paths.length > 0 ? ` (${list(paths)})` : ''}${ref === null ? '' : `; ${base} is at ${ref}`}. The pass's copy still has the work. Put Your folder in a clean state on ${base}, then Continue Close`,
    );
  };

  /** Spec §8's table decides what a promotion left in the folder. */
  const classified = async (
    pass: PassDto,
    landing: PassLanding,
    retried: boolean,
  ): Promise<Landed | 'again'> => {
    const project = getProject(db, pass.projectId);
    const input = {
      repo: project.repoPath,
      branch: project.baseBranch,
      expected: landing.base,
      candidate: landing.candidate,
    };
    const row = await deps.git.classifyFolder(input);
    switch (row.row) {
      case 'A':
        return waits(
          pass,
          landing,
          PassLandWait.FolderOffBase,
          [row.head ?? 'a detached HEAD'],
          null,
        );
      case 'B':
        return landed(pass, landing.base, landing.candidate);
      case 'C':
        return retried ? interrupted([], null) : promote(pass, landing, true);
      case 'D':
        return (await deps.git.finishPromotion(input)) === 'promoted'
          ? landed(pass, landing.base, landing.candidate)
          : interrupted([], input.branch);
      case 'E':
        return raced(pass, landing, row.now);
      case 'F':
        return waits(pass, landing, PassLandWait.EditsInTheWay, row.paths, null);
      case 'G':
        return interrupted(row.paths, row.ref);
    }
  };

  /** The base moved under the promotion: merge again, and on the fourth race wait for it to be still. */
  const raced = (pass: PassDto, landing: PassLanding, now: string | null): Landed | 'again' => {
    withdrawWaitCards(deps, pass.projectId, pass.batchId);
    if (landing.attempt < MAX_RACES) {
      write({
        ...live(PassLandStep.Merging, landing.base, landing.candidate, landing.attempt + 1),
      });
      return 'again';
    }
    // The landing stays at `merging`: once the base is still, the base comes in and the gate runs again.
    return waits(
      pass,
      { ...landing, base: now ?? landing.base },
      PassLandWait.BaseMoving,
      [],
      later(BASE_STILL_MS),
      false,
      PassLandStep.Merging,
    );
  };

  /** Spec §6.4 step 7's `promoting`: the fast-forward of Your folder, written before it acts. */
  const promote = async (
    pass: PassDto,
    landing: PassLanding,
    retried = false,
  ): Promise<Landed | 'again'> => {
    const project = getProject(db, pass.projectId);
    const input = {
      repo: project.repoPath,
      branch: project.baseBranch,
      expected: landing.base,
      candidate: landing.candidate,
    };
    write(live(PassLandStep.Promoting, landing.base, landing.candidate, landing.attempt));
    const outcome: Promotion = await deps.git.promoteFastForward(input);
    switch (outcome.kind) {
      case 'promoted':
        return landed(pass, landing.base, landing.candidate);
      case 'base_moved':
        return raced(pass, landing, outcome.now);
      case 'off_base':
        return waits(
          pass,
          landing,
          PassLandWait.FolderOffBase,
          [outcome.head ?? 'a detached HEAD'],
          null,
        );
      case 'in_the_way':
        return waits(
          pass,
          landing,
          PassLandWait.EditsInTheWay,
          [...outcome.changed, ...outcome.kept],
          null,
        );
      case 'index_locked': {
        const nowMs = deps.clock.now().getTime();
        const since =
          landing.wait === PassLandWait.IndexLocked && landing.waitDetail[0] !== undefined
            ? landing.waitDetail[0]
            : new Date(nowMs).toISOString();
        return waits(
          pass,
          landing,
          PassLandWait.IndexLocked,
          [since],
          later(INDEX_RETRY_MS),
          false,
        );
      }
      case 'filters':
        // Nothing was written: the landing is not live, and the close stops until the paths change.
        write(live(PassLandStep.Gating, landing.base, landing.candidate, landing.attempt));
        throw new PassLandingStoppedError(
          `The landing would write paths whose git filters 10db never runs in Your folder: ${list(outcome.paths)}. Take those paths out of the pass, then Continue Close`,
        );
      case 'unclear': {
        const row = await classified(pass, landing, retried);
        return row;
      }
    }
  };

  /** Whether a waiting landing is due again; a base that moved since the last look pushes `base_moving` back. */
  const due = async (pass: PassDto, landing: PassLanding): Promise<boolean> => {
    const project = getProject(db, pass.projectId);
    if (landing.wait === PassLandWait.BaseMoving) {
      const tip = await deps.git.branchTip(project.repoPath, project.baseBranch);
      if (tip !== landing.base) {
        write({ ...landing, base: tip ?? landing.base, retryAt: later(BASE_STILL_MS) });
        return false;
      }
    }
    return landing.retryAt === null || Date.parse(landing.retryAt) <= deps.clock.now().getTime();
  };

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const pass = hooks.closing();
    if (signal.aborted) throw new PassLandingStoppedError('The close was stopped');
    const project = getProject(db, pass.projectId);
    const landing = getPassLanding(db, passId);

    // A promotion that may have written Your folder is read by the classifier before anything else.
    if (landing?.step === PassLandStep.Promoting && landing.wait === null) {
      const next = await classified(pass, landing, false);
      if (next === 'again') continue;
      return next;
    }
    // After the recovery above: a promotion's reading needs no copy, so a copy that is gone blocks nothing.
    const copy = passCheckout(db, pass);
    const branch = passBranch(db, pass);
    if (landing?.wait != null) {
      if (!(await due(pass, landing))) return 'waiting';
      // A wait's card stays while the wait goes on: only its notice comes down for the look.
      deps.state.write((ctx) => {
        clearPassNotice(ctx, passId, CLOSE_NOTICE);
      });
      if (
        landing.step === PassLandStep.Promoting &&
        (await deps.git.commitAt(copy, branch)) === landing.candidate
      ) {
        const next = await promote(pass, landing);
        if (next === 'again') continue;
        return next;
      }
    }

    // The base in, and the gate again, when the base moved since step 3 or step 5.
    const attempt = landing?.wait === PassLandWait.BaseMoving ? 0 : (landing?.attempt ?? 0);
    const t = await deps.git.branchTip(project.repoPath, project.baseBranch);
    if (t === null) throw new InvalidError(`${project.baseBranch} is not in the repository`);
    let c = await deps.git.commitAt(copy, branch);
    // Only a tip a gate passed is promoted. A landing that stopped while merging or gating, or came back
    // from a race, or whose copy moved past its candidate, runs both again from the copy's head; one with
    // no record of its own has the close's gate to lean on only where that gate ran after the base came in.
    const resumed =
      landing !== null && (landing.step !== PassLandStep.Promoting || c !== landing.candidate);
    const behind = !(await deps.git.isAncestor(copy, t, c));
    if (behind || resumed || (hooks.gates && !hooks.gatedAtClose)) {
      write(live(PassLandStep.Merging, t, c, attempt));
      if ((await mergeBaseIn(deps, hooks, signal)) === 'reopened') return reopened(pass);
      c = await deps.git.commitAt(copy, branch);
      if (hooks.gates) {
        write(live(PassLandStep.Gating, t, c, attempt));
        if ((await hooks.gate(c)) === 'reopened') return reopened(pass);
      }
    }
    const next = await promote(pass, live(PassLandStep.Gating, t, c, attempt));
    if (next === 'again') continue;
    return next;
  }
  throw new PassLandingNotSettledError(passId);
}
