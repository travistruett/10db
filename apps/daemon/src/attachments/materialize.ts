import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { readRepoBytesIn, RepoConfigFileError } from '../sessions';

// A task's attached files in a lane's copy: `.10db/attachments/<name>`, read-only, beside a `.gitignore`
// of `*` that ignores itself and every file, so git status, `git add -A` and every commit pass them by and
// no git state is written.

/** Where a lane reads its task's attached files, relative to its copy. */
export const ATTACHMENTS_DIR = '.10db/attachments';

const IGNORE_ALL = '*\n';

/** What a placing needs of an attachment's row. */
export interface AttachmentToPlace {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
  readonly storedPath: string;
  readonly description: string;
}

/** A file as the lane finds it: its name in `.10db/attachments`, which may differ from the row's. */
export interface PlacedAttachment {
  readonly name: string;
  /** `.10db/attachments/<name>`, relative to the copy. */
  readonly path: string;
  readonly size: number;
  readonly description: string;
}

/**
 * The copy holds something other than a folder of its own where the attached files go. A lane writes its copy,
 * so that entry may be a symlink out of it; the daemon, which runs outside the sandbox, never writes through it.
 */
export class AttachmentsPathTakenError extends Error {
  override readonly name = 'AttachmentsPathTakenError';
  constructor(path: string) {
    super(
      `${path} in the copy is not a folder of its own, so the attached files were not put there`,
    );
  }
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

// A lane writes its copy and the daemon runs outside the sandbox, so every entry here is read as the entry it
// is, never as what a link points at: a link is told by `lstat`, and a file is opened by `openInRoot`, which
// refuses a link at the file or at a folder on the way to it.

/**
 * The bytes of the regular file `name` in the copy's attachments folder, at most `maxBytes`; null when it
 * is missing, bigger, not a regular file, or behind a link.
 */
async function heldBytes(checkout: string, name: string, maxBytes: number): Promise<Buffer | null> {
  try {
    return (await readRepoBytesIn(checkout, `${ATTACHMENTS_DIR}/${name}`, maxBytes))?.bytes ?? null;
  } catch (error) {
    if (error instanceof RepoConfigFileError) return null;
    throw error;
  }
}

async function entryAt(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** Makes the folder when nothing is at `path`, and refuses an entry there that is not a folder of its own. */
async function ownFolder(path: string): Promise<void> {
  const held = await entryAt(path);
  if (held === null) await mkdir(path);
  else if (!held.isDirectory()) throw new AttachmentsPathTakenError(path);
}

/** Whether the copy already holds this attachment under `name`: a regular file of its size and hash. */
async function holds(checkout: string, name: string, row: AttachmentToPlace): Promise<boolean> {
  const bytes = await heldBytes(checkout, name, row.size);
  return bytes !== null && createHash('sha256').update(bytes).digest('hex') === row.sha256;
}

/** `name`, then `stem-2.ext`, `stem-3.ext`… */
function* candidates(name: string): Generator<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  yield name;
  for (let n = 2; ; n += 1) yield `${stem}-${String(n)}${ext}`;
}

/**
 * Leaves a `.gitignore` of `*` in `dir`. Any other entry holding the name is replaced by a rename, which takes
 * the place of a link and never writes to what it points at.
 */
async function ignoreEverything(checkout: string, dir: string): Promise<void> {
  const path = join(dir, '.gitignore');
  const held = await heldBytes(checkout, '.gitignore', IGNORE_ALL.length);
  if (held?.toString('utf8') === IGNORE_ALL) return;
  const temporary = join(dir, `.${randomUUID()}.part`);
  try {
    await writeFile(temporary, IGNORE_ALL, { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** Clones the kept file beside its place, makes it read-only, then renames it in, so no half file shows. */
async function placeCopy(from: string, to: string, dir: string): Promise<void> {
  const temporary = join(dir, `.${randomUUID()}.part`);
  try {
    await copyFile(from, temporary, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    await chmod(temporary, 0o444);
    await rename(temporary, to);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * The files of `rows` already in the checkout's `.10db/attachments`, under the names placing gave them. It
 * writes nothing, so a session may ask for it at any time.
 */
export async function placedAttachments(
  checkout: string,
  rows: readonly AttachmentToPlace[],
): Promise<PlacedAttachment[]> {
  const placed: PlacedAttachment[] = [];
  for (const row of rows) {
    for (const name of candidates(row.name)) {
      const path = `${ATTACHMENTS_DIR}/${name}`;
      // Placing takes the first free name, so nothing of this file's is past a name no entry holds.
      if ((await entryAt(join(checkout, path))) === null) break;
      if (!(await holds(checkout, name, row))) continue;
      placed.push({ name, path, size: row.size, description: row.description });
      break;
    }
  }
  return placed;
}

/**
 * Places each file in the checkout's `.10db/attachments`, read-only, and answers where each is. A file
 * already there with the same size and hash is left as it is; a different file holding its name (another
 * task's, in a copy a batch shares) is never touched, and this one takes the next free name.
 */
export async function placeAttachments(
  checkout: string,
  rows: readonly AttachmentToPlace[],
): Promise<PlacedAttachment[]> {
  if (rows.length === 0) return [];
  const dir = join(checkout, ATTACHMENTS_DIR);
  await ownFolder(dirname(dir));
  await ownFolder(dir);
  await ignoreEverything(checkout, dir);
  const placed: PlacedAttachment[] = [];
  for (const row of rows) {
    for (const name of candidates(row.name)) {
      const path = join(dir, name);
      const held = await entryAt(path);
      if (held === null) await placeCopy(row.storedPath, path, dir);
      else if (!held.isFile() || held.size !== row.size || !(await holds(checkout, name, row)))
        continue;
      placed.push({
        name,
        path: `${ATTACHMENTS_DIR}/${name}`,
        size: row.size,
        description: row.description,
      });
      break;
    }
  }
  return placed;
}
