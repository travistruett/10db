import { PassCopyState, PassState, TakeOutStep, type PassDto, type PassId } from '@10db/contracts';
import {
  findOpenPass,
  getPass,
  getTaskKeptWork,
  lastTakeOut,
  listHolds,
  listPassTasks,
  listPassesIn,
  passCopyFacts,
  listActiveProjects,
  listUnfinishedAbandons,
  listUnfinishedTakeOuts,
  openHolds,
} from '@10db/db';
import { passCheckout, type PassCopyRuns } from '../delivery';
import { abandonPass } from './abandon';
import { passFolderOn } from './folder';
import { passBranch } from './kept-work';
import { putBackKeptWork } from './put-back';
import { keepOrLetGo } from './shared-chain';
import { holdRef } from './shared-hold';
import { resumeSignOffWaits, type SignOffDeps } from './sign-off';
import { takeOut, TakeOutWithin, type TakeOutDeps } from './take-out';

// Workbench spec §12: at start-up, after the runs' own recovery, each open pass goes on from its rows.

/** The copy states a restart goes on from by running the copy again (spec §10). */
const COPY_RUNS: readonly PassCopyState[] = [
  PassCopyState.Making,
  PassCopyState.SettingUp,
  PassCopyState.Starting,
  PassCopyState.PuttingBack,
];

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Puts back the saved work of each task the pass holds that still records some, as when the daemon
 * stopped inside the put-back the pass's opening or an Add Page runs; a task being taken out of this
 * pass is left to its take-out, while one taken out of it earlier and added back is put back.
 */
async function putBackAgain(deps: TakeOutDeps, passId: PassId, repo: string): Promise<void> {
  const db = deps.state.db;
  for (const task of listPassTasks(db, passId)) {
    const last = lastTakeOut(db, task.id);
    if (
      getTaskKeptWork(db, task.id) === null ||
      (last?.passId === passId && last.step < TakeOutStep.Done)
    )
      continue;
    try {
      await putBackKeptWork(deps, { repo, taskId: task.id });
    } catch (error) {
      deps.logger.warn(
        { passId, taskId: task.id, err: errorText(error) },
        'saved work not put back',
      );
    }
  }
}

/**
 * The pass's shared holds after a stop (spec §12): each hold's record is at its ref again, remade
 * from its row where the stop lost it, and, while the folder is on the pass's branch, each hold a
 * turn left open is kept on the chain and released, so no area is held with no turn running and the
 * resumed turn asks for it again.
 */
async function settleHolds(deps: TakeOutDeps, pass: PassDto, repo: string): Promise<void> {
  const prefix = `refs/10db/passes/${pass.id}/holds/`;
  const refs = new Set(await deps.git.keptRefs(repo, prefix));
  for (const hold of listHolds(deps.state.db, pass.id)) {
    const ref = holdRef(pass.id, hold.claimId);
    if (!refs.has(ref) && (await deps.git.hasCommit(repo, hold.recordSha)))
      await deps.git.keepRef(repo, ref, hold.recordSha);
  }
  // While the folder is off the pass's branch its files are not the hold's: the hold stays open,
  // and the next turn's end or start-up on the branch keeps it.
  if ((await deps.git.currentBranch(repo)) !== passBranch(deps.state.db, pass)) return;
  for (const hold of openHolds(deps.state.db, pass.id)) await keepOrLetGo(deps, hold.claimId);
}

/**
 * Start-up, after `recoverOnStartup`: each pass's shared holds are settled (`settleHolds`); each open
 * pass whose folder is off its branch gets its one card
 * (never a repoint), one on it puts back saved work a restart cut short (a copy not yet ready runs from its state instead), and each take-out the builder asked for that a stop cut short goes on as a job.
 * An Abandon that has not finished goes on as a job from its recorded step, its take-outs inside it;
 * a close's go on with it. Nothing here waits for those jobs.
 */
export async function resumePassWork(
  deps: TakeOutDeps & SignOffDeps,
  copies: Pick<PassCopyRuns, 'start' | 'stop' | 'retire'>,
): Promise<void> {
  const db = deps.state.db;
  for (const project of listActiveProjects(db)) {
    const pass = findOpenPass(db, project.id);
    if (pass === undefined) continue;
    // A copy not yet ready goes on from its recorded state, in its own run, which nothing here awaits
    // (an install, an app start or a setup holds up nothing after it); its put-back follows the setup.
    // A failed copy waits for Try Again. Holds and saved work are the copy's once it is ready.
    if (pass.state === PassState.Open && COPY_RUNS.includes(pass.copy.state)) {
      copies.start(pass.id);
      continue;
    }
    if (pass.state === PassState.Open && pass.copy.state === PassCopyState.Failed) continue;
    try {
      await settleHolds(deps, pass, passCheckout(db, pass));
    } catch (error) {
      deps.logger.warn(
        { projectId: project.id, passId: pass.id, err: errorText(error) },
        'shared holds not kept at start-up',
      );
    }
    if (pass.state !== PassState.Open) continue;
    try {
      if (await passFolderOn(deps, pass.id))
        await putBackAgain(deps, pass.id, passCheckout(db, pass));
    } catch (error) {
      deps.logger.warn(
        { projectId: project.id, passId: pass.id, err: errorText(error) },
        'pass folder not read at start-up',
      );
    }
  }
  // A sign-off that waited on a hold: it lands if the hold has closed, else it waits again.
  resumeSignOffWaits(deps);
  // An Abandon goes on from its own recorded step, its take-outs inside it.
  const abandoning = {
    ...deps,
    stopCopy: (passId: PassId) => copies.stop(passId),
    retireCopy: (passId: PassId) => copies.retire(passId),
  };
  for (const pass of listUnfinishedAbandons(db))
    abandonPass(abandoning, pass.id).catch((error: unknown) => {
      deps.logger.warn(
        { passId: pass.id, err: errorText(error) },
        'abandon not finished at start-up',
      );
    });
  // A copy a restart found `retiring`, or one whose pass closed before its retire began, is taken away
  // now; every step of it is safe to repeat.
  for (const state of [PassState.Closed, PassState.Settled, PassState.Abandoned])
    for (const pass of listPassesIn(db, state))
      if (pass.copy.state !== PassCopyState.Gone && passCopyFacts(db, pass.id).copyId !== null)
        copies.retire(pass.id).catch((error: unknown) => {
          deps.logger.warn(
            { passId: pass.id, err: errorText(error) },
            'pass copy not retired at start-up',
          );
        });
  for (const row of listUnfinishedTakeOuts(db)) {
    if (getPass(db, row.passId).state !== PassState.Open) continue;
    takeOut(deps, { taskId: row.taskId, within: TakeOutWithin.Alone }).catch((error: unknown) => {
      deps.logger.warn(
        { passId: row.passId, taskId: row.taskId, err: errorText(error) },
        'take-out not finished at start-up',
      );
    });
  }
}
