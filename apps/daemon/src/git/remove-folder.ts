import { chmod, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

/** Lets this user change what is in `folder` and in every folder below it. A link is not followed. */
async function openUp(folder: string): Promise<void> {
  await chmod(folder, 0o700);
  for (const child of await readdir(folder, { withFileTypes: true }))
    if (child.isDirectory()) await openUp(join(folder, child.name));
}

/**
 * Removes a folder and all in it, a tool's read-only folders included, which neither git nor `rm` can empty. No
 * file's mode is changed, since a file may be one with a package store's.
 */
export async function removeFolder(folder: string): Promise<void> {
  await openUp(folder);
  await rm(folder, { recursive: true, force: true });
}
