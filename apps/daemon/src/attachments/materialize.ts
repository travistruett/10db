import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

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

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

async function sizeAt(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** `name`, then `stem-2.ext`, `stem-3.ext`… */
function* candidates(name: string): Generator<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  yield name;
  for (let n = 2; ; n += 1) yield `${stem}-${String(n)}${ext}`;
}

async function ignoreEverything(dir: string): Promise<void> {
  const path = join(dir, '.gitignore');
  const held = await readFile(path, 'utf8').catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (held !== IGNORE_ALL) await writeFile(path, IGNORE_ALL);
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
  await mkdir(dir, { recursive: true });
  await ignoreEverything(dir);
  const placed: PlacedAttachment[] = [];
  for (const row of rows) {
    for (const name of candidates(row.name)) {
      const path = join(dir, name);
      const size = await sizeAt(path);
      if (size === null) await placeCopy(row.storedPath, path, dir);
      else if (size !== row.size || (await sha256Of(path)) !== row.sha256) continue;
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
