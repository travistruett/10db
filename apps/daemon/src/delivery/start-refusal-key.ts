import type { TaskId } from '@10db/contracts';

const START_REFUSED_KEY_PREFIX = 'start-refused:';

/**
 * Why a start was refused, by a name that does not change with the card's words: the same refusal of the same
 * tasks folds into the card still open, however the card's title or text is worded.
 */
export const StartRefusalCause = {
  LanesRunning: 'lanes-running',
  DirtyFolder: 'dirty-folder',
  GitFilters: 'git-filters',
  NoOrigin: 'no-origin',
  FetchFailed: 'fetch-failed',
  BranchMissing: 'branch-missing',
  GhNotInstalled: 'gh-not-installed',
  GhSignedOut: 'gh-signed-out',
  GhFailed: 'gh-failed',
  OriginNotGithub: 'origin-not-github',
  UnfinishedDependencies: 'unfinished-dependencies',
  DependencyElsewhere: 'dependency-elsewhere',
  UnmergedDependencies: 'unmerged-dependencies',
  LeftInFolder: 'left-in-folder',
  Error: 'error',
  NotJoined: 'not-joined',
  JoinInterrupted: 'join-interrupted',
  CutInterrupted: 'cut-interrupted',
  PathExists: 'path-exists',
  SeedFailed: 'seed-failed',
  InstallFailed: 'install-failed',
} as const;
export type StartRefusalCause = (typeof StartRefusalCause)[keyof typeof StartRefusalCause];

export const startRefusedKey = (taskIds: readonly TaskId[], cause: StartRefusalCause): string =>
  `${START_REFUSED_KEY_PREFIX}${[...taskIds].sort().join(',')}:${cause}`;
