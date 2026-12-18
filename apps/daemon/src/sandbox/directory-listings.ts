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

/** Lane copies come and go, so the directories walked longest ago are forgotten past this many. */
const MAX_DIRECTORIES = 100_000;

/** Starts every name a walk looks for: `EnvNames`' secrets and templates, in a lane's walk and a chat's. */
const KEPT_PREFIXES = ['.env', '.dev.vars'].map(foldPathCase);

const NO_ENTRIES: readonly Dirent[] = [];

interface Listing {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly entries: readonly Dirent[];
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
 */
export function createDirectoryListings(
  deps: { readonly list?: ListDirectory; readonly now?: () => number } = {},
): ListDirectory {
  const list = deps.list ?? listDirectory;
  const now = deps.now ?? Date.now;
  // In the order they were last walked, which a Map keeps.
  const listings = new Map<string, Listing>();
  return async (dir) => {
    // Both before the listing: a change made after them moves the timestamps the next walk compares.
    const at = now();
    const { dev, ino, mtimeNs, ctimeNs, mtimeMs, ctimeMs } = await stat(dir, { bigint: true });
    const known = listings.get(dir);
    listings.delete(dir);
    if (
      known !== undefined &&
      known.dev === dev &&
      known.ino === ino &&
      known.ino === ino &&
      known.mtimeNs === mtimeNs &&
      known.ctimeNs === ctimeNs
    ) {
      listings.set(dir, known);
      return known.entries;
    }
    const kept = (await list(dir)).filter(isKept);
    const entries = kept.length === 0 ? NO_ENTRIES : kept;
    if (at - Number(mtimeMs > ctimeMs ? mtimeMs : ctimeMs) >= SETTLED_AFTER_MS) {
      listings.set(dir, { dev, ino, mtimeNs, ctimeNs, entries });
      const oldest = listings.size > MAX_DIRECTORIES ? listings.keys().next() : null;
      if (oldest?.done === false) listings.delete(oldest.value);
    }
    return entries;
  };
}
