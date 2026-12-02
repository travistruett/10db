import { listProjects, projectGateVerdicts, type WriteContext } from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import {
  CAUSE_ACTIVITY_AT,
  CAUSE_OPENED_AT,
  causeTimeOf,
  closeCause,
  FOLDER_QUIET_MS,
  openProjectCause,
  ProjectCause,
  projectCauseKey,
  workspaceAsksOf,
} from './project-cause';

/** How often open project causes are looked at for one that has ended. */
const CAUSE_SWEEP_MS = 60_000;
/** Passing gates of the project after a crash cause opened, before it closes. */
const PASSES_TO_CLOSE = 2;

/**
 * Closes each project cause that has ended, in the caller's write, and answers how many. A folder cause ends
 * after an hour with nothing held, written or asked, and never while a request for another workspace stands on
 * it. A gate-crash cause ends once two gates of the project have passed since it opened.
 */
export function closeEndedCauses(ctx: WriteContext): number {
  let closed = 0;
  for (const project of listProjects(ctx.tx)) {
    const folder = openProjectCause(ctx.tx, project.id, ProjectCause.Folder);
    if (folder !== undefined) {
      const touched = Date.parse(causeTimeOf(folder, CAUSE_ACTIVITY_AT));
      if (
        Date.parse(ctx.now) - touched >= FOLDER_QUIET_MS &&
        workspaceAsksOf(folder.detail).length === 0
      ) {
        closeCause(
          ctx,
          project.id,
          projectCauseKey(ProjectCause.Folder, project.id),
          'An hour passed with no held task, no write inside a claim and no request for another workspace',
        );
        closed += 1;
      }
    }
    const crash = openProjectCause(ctx.tx, project.id, ProjectCause.GateCrash);
    if (crash !== undefined) {
      const since = causeTimeOf(crash, CAUSE_OPENED_AT);
      const passed = projectGateVerdicts(ctx.tx, project.id, { since }).filter(
        (v) => v.exitCode === 0,
      );
      if (passed.length >= PASSES_TO_CLOSE) {
        closeCause(
          ctx,
          project.id,
          projectCauseKey(ProjectCause.GateCrash, project.id),
          'Two checks of the project passed since the crashes',
        );
        closed += 1;
      }
    }
  }
  return closed;
}

export interface CauseSweep {
  start(): void;
  stop(): void;
}

/** Closes project causes that ended, once a minute on the injected clock. */
export function createCauseSweep(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly logger: Logger;
}): CauseSweep {
  let timer: Timer | null = null;
  let started = false;

  function loop(): void {
    try {
      const closed = deps.state.write((ctx) => closeEndedCauses(ctx));
      if (closed > 0) deps.logger.info({ closed }, 'project cause cards closed');
    } catch (error) {
      deps.logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'cause sweep failed',
      );
    }
    if (started) timer = deps.clock.setTimeout(loop, CAUSE_SWEEP_MS);
  }

  return {
    start() {
      started = true;
      timer ??= deps.clock.setTimeout(loop, CAUSE_SWEEP_MS);
    },
    stop() {
      started = false;
      timer?.cancel();
      timer = null;
    },
  };
}
