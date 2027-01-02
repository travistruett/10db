import { folderCommand, type ProjectDto, type ProjectId } from '@10db/contracts';
import type { Clock, Timer } from '../clock';
import type { Logger } from '../log';

// When a project's sign-in is checked by itself: once the daemon listens, whenever its app address or
// dev login command changes, and once a day for each project that has both. While its sign-in is failing,
// or its failure card is open, with no setup task open it is checked every hour as well, and when its code
// changes (`recheck`), so a fix made by hand is seen and the card closes.

const SIGN_IN_CHECK_EVERY_MS = 24 * 60 * 60_000;

/** How often a project whose sign-in is failing, with no setup task open, is checked again. */
const SIGN_IN_FAILING_RECHECK_MS = 60 * 60_000;

/** A project a sign-in check is worth running for: live, with an app address and a dev login. */
export function checkable(
  project: Pick<ProjectDto, 'appUrl' | 'devLoginCommand' | 'archivedAt'>,
): boolean {
  return (
    project.archivedAt === null &&
    project.appUrl !== null &&
    folderCommand(project.devLoginCommand) !== null
  );
}

export interface SignInScheduleDeps {
  readonly clock: Clock;
  readonly logger: Logger;
  /** Settles once the daemon's API listens, as no check runs before then. */
  readonly ready: Promise<unknown>;
  readonly projects: () => readonly Pick<
    ProjectDto,
    'id' | 'appUrl' | 'devLoginCommand' | 'archivedAt'
  >[];
  /** Runs the check; `fresh` stops one under way, whose project changed since it began. */
  readonly check: (projectId: ProjectId, fresh: boolean) => Promise<unknown>;
  /** Whether the project's sign-in is failing: a failed check left its record, or its card is open. */
  readonly failing: (projectId: ProjectId) => boolean;
  /** Whether a task is setting the project's sign-in up. */
  readonly setupOpen: (projectId: ProjectId) => boolean;
  /** Told a project has nothing to check any more (its app address or dev login command was cleared). */
  readonly nothingToCheck: (projectId: ProjectId) => void;
  /** Reads a project as it stands now. */
  readonly project: (
    projectId: ProjectId,
  ) => Pick<ProjectDto, 'id' | 'appUrl' | 'devLoginCommand' | 'archivedAt'>;
}

export interface SignInSchedule {
  /** A project's app address or dev login command changed: checks it now, or stands down if none is left. */
  changed(projectId: ProjectId): void;
  /**
   * Checks a project whose sign-in is failing and has no setup task open, sharing a check under way. Anything
   * else is left alone, and it never offers a sign-in setup, so Not Now on that offer holds. `fresh` replaces a
   * check under way, which began before what is rechecked for.
   */
  recheck(projectId: ProjectId, fresh?: boolean): void;
  stop(): void;
}

/** Starts the checks at daemon start, then every day and every hour for a failing sign-in, until stopped. */
export function startSignInSchedule(deps: SignInScheduleDeps): SignInSchedule {
  let stopped = false;
  let timer: Timer | null = null;
  let recheckTimer: Timer | null = null;

  const checkOne = async (projectId: ProjectId, fresh: boolean): Promise<void> => {
    try {
      await deps.check(projectId, fresh);
    } catch (error) {
      if (!stopped)
        deps.logger.warn(
          { projectId, err: error instanceof Error ? error.message : String(error) },
          'could not check the picture sign-in',
        );
    }
  };

  const runAll = async (): Promise<void> => {
    for (const project of deps.projects()) {
      if (stopped) return;
      if (checkable(project)) await checkOne(project.id, false);
    }
  };

  const daily = (): void => {
    timer = deps.clock.setTimeout(() => {
      void runAll().finally(() => {
        if (!stopped) daily();
      });
    }, SIGN_IN_CHECK_EVERY_MS);
  };

  const recheckable = (project: Parameters<typeof checkable>[0] & { id: ProjectId }): boolean =>
    checkable(project) && deps.failing(project.id) && !deps.setupOpen(project.id);

  const recheckFailing = async (): Promise<void> => {
    for (const project of deps.projects()) {
      if (stopped) return;
      if (recheckable(project)) await checkOne(project.id, false);
    }
  };

  const recheck = (): void => {
    recheckTimer = deps.clock.setTimeout(() => {
      void recheckFailing().finally(() => {
        if (!stopped) recheck();
      });
    }, SIGN_IN_FAILING_RECHECK_MS);
  };

  void deps.ready.then(() => {
    if (stopped) return;
    recheck();
    void runAll().finally(() => {
      if (!stopped) daily();
    });
  });

  return {
    changed(projectId) {
      if (stopped) return;
      if (checkable(deps.project(projectId))) void checkOne(projectId, true);
      else deps.nothingToCheck(projectId);
    },
    recheck(projectId, fresh = false) {
      if (stopped) return;
      const project = deps.project(projectId);
      if (recheckable(project)) void checkOne(projectId, fresh);
    },
    stop() {
      stopped = true;
      timer?.cancel();
      recheckTimer?.cancel();
    },
  };
}
