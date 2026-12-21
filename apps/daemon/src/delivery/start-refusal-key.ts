import { listOpenFlagRows, type DbReader } from '@10db/db';
import type { TaskId } from '@10db/contracts';
import type { InboxService } from '../inbox';

/** The head of every refused start's fold key. */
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

/** The fold key of the card refusing the start of `taskIds` for `cause`. */
export const startRefusedKey = (taskIds: readonly TaskId[], cause: StartRefusalCause): string =>
  `${START_REFUSED_KEY_PREFIX}${[...taskIds].sort().join(',')}:${cause}`;

const CAUSES: ReadonlySet<string> = new Set(Object.values(StartRefusalCause));

/**
 * Closes, once at start, each open refused-start card an earlier daemon raised under a key that ended in its
 * title: a repeat of the refusal now folds under the cause's name, so the old card would be left beside the new
 * one. The builder starts again and gets the card in its new words. Returns how many it closed.
 */
export function closeStartRefusalsUnderTitleKeys(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const card of listOpenFlagRows(db)) {
    const key = card.foldKey;
    if (key === null || !key.startsWith(START_REFUSED_KEY_PREFIX)) continue;
    const rest = key.slice(START_REFUSED_KEY_PREFIX.length);
    if (CAUSES.has(rest.slice(rest.indexOf(':') + 1))) continue;
    inbox.resolve(
      card.id,
      'This refusal is raised again in new words if the start is tried again.',
    );
    closed += 1;
  }
  return closed;
}
