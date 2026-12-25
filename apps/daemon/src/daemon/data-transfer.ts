import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  Answerer,
  ConflictError,
  EXPORT_LEAVES_OUT,
  InvalidError,
  RestoreOutcome,
  type ExportResultDto,
  type MissingRepoDto,
  type ProjectDto,
  type ProjectId,
  type RestoreInput,
  type RestoreResultDto,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getProject,
  listActiveProjects,
  listProjects,
  setProjectRepoPath,
  type TendbDatabase,
} from '@10db/db';
import { exportDatabase, stageRestore } from '../backups';
import type { Clock } from '../clock';
import { repoThere } from '../delivery';
import type { StateStore } from '../events';
import { projectPinKey } from '../git';
import { exportFolderOf } from '../plan-record';
import { checkoutConflictsWithRoot } from './worktree-root';

/** How long after answering a restore 10db restarts, so the answer reaches the app. */
const RESTART_DELAY_MS = 250;

/** Export and Restore From Export, and pointing a restored project at its repository. */
export interface DataTransfer {
  /** An agent's export goes only where a Plan's may (`exportFolderOf`); the builder picks any folder. */
  exportData(dir: string, by: Answerer): Promise<ExportResultDto>;
  restoreData(input: RestoreInput): RestoreResultDto;
  missingRepos(): MissingRepoDto[];
  setRepoPath(projectId: ProjectId, repoPath: string): ProjectDto;
}

export function createDataTransfer(deps: {
  readonly db: TendbDatabase;
  readonly state: StateStore;
  readonly dataDir: string;
  readonly backupsDir: string;
  readonly worktreeRoot: string;
  readonly sandboxRoots: readonly string[];
  readonly migrationsDir: string;
  readonly nativeBinding?: string;
  readonly clock: Clock;
  /** Restarts 10db; absent where nothing would start it again. */
  readonly onRestartRequested?: () => void;
  /** Records the checkout a project was just pointed at, as the daemon trusts it. */
  readonly pinCheckout: (repoPath: string) => void;
  /** Makes what a restore left to be made for the project, and looks for work to start. */
  readonly onRepoPointed: (projectId: ProjectId) => void;
}): DataTransfer {
  const sqlite = deps.nativeBinding === undefined ? {} : { nativeBinding: deps.nativeBinding };
  // One export at a time: each uses the same scratch file.
  let exporting: Promise<unknown> = Promise.resolve();
  return {
    exportData(dir, by) {
      const run = async (): Promise<ExportResultDto> => ({
        file: await exportDatabase(
          { db: deps.db, backupsDir: deps.backupsDir, now: deps.clock.now(), ...sqlite },
          by === Answerer.Builder
            ? dir
            : await exportFolderOf(dir, {
                checkouts: listProjects(deps.db).map((project) => project.repoPath),
                worktreeRoot: deps.worktreeRoot,
                dataDir: deps.dataDir,
                sandboxRoots: deps.sandboxRoots,
              }),
        ),
        leftOut: [...EXPORT_LEAVES_OUT],
      });
      const next = exporting.then(run, run);
      exporting = next;
      return next;
    },
    restoreData(input) {
      const staged = stageRestore(
        {
          db: deps.db,
          dataDir: deps.dataDir,
          worktreeRoot: deps.worktreeRoot,
          migrationsDir: deps.migrationsDir,
          now: deps.clock.now(),
          ...sqlite,
        },
        input,
      );
      if (staged === 'needs_confirmation') return { outcome: RestoreOutcome.NeedsConfirmation };
      const restart = deps.onRestartRequested;
      if (!restart) return { outcome: RestoreOutcome.RestartNeeded };
      deps.clock.setTimeout(restart, RESTART_DELAY_MS);
      return { outcome: RestoreOutcome.Restarting };
    },
    missingRepos: () =>
      listActiveProjects(deps.db)
        .filter((project) => !repoThere(project.repoPath))
        .map(({ id, name, repoPath }) => ({ projectId: id, name, repoPath })),
    setRepoPath(projectId, chosen) {
      const project = getProject(deps.db, projectId);
      // Only a repository that has gone is moved: a live one has runs and worktrees tied to it.
      if (repoThere(project.repoPath)) {
        throw new ConflictError(`${project.name}'s repository is still at ${project.repoPath}.`);
      }
      if (!isAbsolute(chosen) || !existsSync(join(chosen, '.git'))) {
        throw new InvalidError(`${chosen} is not a git repository`);
      }
      // Stored by real path, as a new project is: a path that leads elsewhere later is refused as moved.
      const repoPath = realpathSync.native(chosen);
      if (checkoutConflictsWithRoot(deps.worktreeRoot, repoPath)) {
        throw new InvalidError(
          `${repoPath} overlaps the worktree root ${deps.worktreeRoot}: a checkout may not contain it or lie inside it.`,
        );
      }
      deps.state.write((ctx) => {
        setProjectRepoPath(ctx, projectId, repoPath);
        deleteAppSetting(ctx, projectPinKey(projectId));
      });
      deps.pinCheckout(repoPath);
      deps.onRepoPointed(projectId);
      return getProject(deps.db, projectId);
    },
  };
}
