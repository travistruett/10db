import { lstatSync, readdirSync, realpathSync, statSync, type Dirent } from 'node:fs';

import { realPathOf } from './paths';

// Questions about a path that answer false, null or an empty list when it can't be read.

/** True when `path` is a directory itself, not a link to one. */
export function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Whether `path` is itself a symbolic link. */
export function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Whether `path` is a directory or a link to one. */
export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The real path in the letter case stored on disk, which macOS's native call returns. */
export function realPathOrNull(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

/** The real path as Node's JavaScript walk spells it, which keeps the letter case it was given. */
export function jsRealPathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** `realPathOf`, or null when a component cannot be examined. */
export function resolvedOrNull(path: string): string | null {
  try {
    return realPathOf(path);
  } catch {
    return null;
  }
}

/** What a directory holds, in the order the file system lists it. */
export function directoryEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** The names in a directory by code unit, so the same folder always reads in the same order. */
export function sortedNames(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}
