import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { foldPathCase } from '../guard';

/** Reads one directory's entries for a walk that looks for secret files. */
export type ListDirectory = (dir: string) => Promise<readonly Dirent[]>;

export const listDirectory: ListDirectory = (dir) => readdir(dir, { withFileTypes: true });

/**
 * How long a directory must have been still when it was listed for its listing to be kept. A file system's
 * clock can be as coarse as two seconds, so a file made just after a listing can leave the timestamps as they were.
 */
const SETTLED_AFTER_MS = 2_000;

/**
 * How many directories are remembered at most. Past it the rest are listed on every walk, and none is
 * forgotten to make room: a walk of more than this many would forget each just before the next walk needs it.
 */
const MAX_DIRECTORIES = 250_000;

/** Lane copies come and go, so a full memory may forget a directory no walk has reached for this long. */
const FORGOTTEN_AFTER_MS = 24 * 60 * 60 * 1000;

/** A full memory is searched for forgettable directories at most this often, not once for each directory. */
const SEARCHED_EVERY_MS = 60 * 60 * 1000;

/** Starts every name a walk looks for: `EnvNames`' secrets and templates, in a lane's walk and a chat's. */
const KEPT_PREFIXES = ['.env', '.dev.vars'].map(foldPathCase);

const NO_ENTRIES: readonly Dirent[] = [];

interface Listing {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly entries: readonly Dirent[];
  /** When a walk last reached it, in ms. */
  walkedAt: number;
}

function isKept(entry: Dirent): boolean {
  if (entry.isDirectory()) return true;
  const name = foldPathCase(entry.name);
  return KEPT_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/**
 * A directory lister for the secret-file walks that remembers each directory and lists it again only when
 * its timestamps moved. Adding, removing or renaming an entry moves its directory's, so a new `.env` is always
 * seen. It answers the subdirectories and the `.env*` and `.dev.vars*` entries only, and never remembers a
 * failure: an error keeps its `code`. Walks may share one at the same time, as each checks the timestamps itself.
 * Once it holds `limit` directories, one it doesn't know is only listed, with no timestamps read, so a walk
 * past the limit costs no more than one that remembers nothing.
 */
export function createDirectoryListings(
  deps: {
    readonly list?: ListDirectory;
    readonly now?: () => number;
    readonly limit?: number;
  } = {},
): ListDirectory {
  const list = deps.list ?? listDirectory;
  const now = deps.now ?? Date.now;
  const limit = deps.limit ?? MAX_DIRECTORIES;
  const listings = new Map<string, Listing>();
  let searchedAt = -Infinity;
  const hasRoom = (at: number): boolean => {
    if (listings.size >= limit && at - searchedAt >= SEARCHED_EVERY_MS) {
      searchedAt = at;
      for (const [dir, { walkedAt }] of listings)
        if (at - walkedAt >= FORGOTTEN_AFTER_MS) listings.delete(dir);
    }
    return listings.size < limit;
  };
  const listKept = async (dir: string): Promise<readonly Dirent[]> => {
    const kept = (await list(dir)).filter(isKept);
    return kept.length === 0 ? NO_ENTRIES : kept;
  };
  return async (dir) => {
    // The clock and the timestamps are read before the listing: a change made after them moves the
    // timestamps the next walk compares.
    const at = now();
    const known = listings.get(dir);
    // Before any await, so a search that runs meanwhile doesn't forget it.
    if (known !== undefined) known.walkedAt = at;
    else if (!hasRoom(at)) return listKept(dir);
    const { dev, ino, mtimeNs, ctimeNs, mtimeMs, ctimeMs } = await stat(dir, { bigint: true });
    if (
      known !== undefined &&
      known.dev === dev &&
      known.ino === ino &&
      known.mtimeNs === mtimeNs &&
      known.ctimeNs === ctimeNs
    )
      return known.entries;
    listings.delete(dir);
    const entries = await listKept(dir);
    const settled = at - Number(mtimeMs > ctimeMs ? mtimeMs : ctimeMs) >= SETTLED_AFTER_MS;
    // Checked again: directories are walked together, so others may have taken the last places meanwhile.
    if (settled && listings.size < limit)
      listings.set(dir, { dev, ino, mtimeNs, ctimeNs, entries, walkedAt: at });
    return entries;
  };
}
