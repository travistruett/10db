import { createHash } from 'node:crypto';
import { type BigIntStats, close, fstat, lstatSync, read, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  InboxKind,
  InboxState,
  PermissionChoice,
  type InboxItemDto,
  type InboxItemId,
  type PermissionRuleDto,
  type WorkstreamId,
} from '@10db/contracts';
import { allowedWriteFor, storableRule } from '../permissions';
import { LinkInPathError, openInRoot } from '../sessions';

/** The tools whose permission cards name the file they write (the broker's edit family). */
const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** The states of a permission card its builder has answered. */
export const ANSWERED_STATES = [
  InboxState.Answered,
  InboxState.Delivering,
  InboxState.Resolved,
] as const;

/** How many of a project's latest answered cards are read for an allowance. */
export const ANSWERED_CARDS_READ = 500;

/** A write the builder allowed, as an answered Allow Edit card or a stored rule says. */
export interface EditAllowance {
  /** The card behind it; null for a stored rule. */
  readonly cardId: InboxItemId | null;
  readonly workstreamId: WorkstreamId | null;
  /** What names this allowance's single use; null for a stored rule. */
  readonly useKey: string | null;
  /** The file, as the card or rule names it: absolute, or relative to the lane's checkout. */
  readonly path: string;
  /** Whether it covers every write to the path (a stored rule, or a choice that stored one), not one. */
  readonly standing: boolean;
  /**
   * The SHA-256 of the file this lane's allowed call makes, the only write a single-use card then excuses;
   * null when the card asks for that exact write but none was recorded (it excuses no settled write), absent
   * for a card from before (it excuses the next write to its path).
   */
  readonly expected?: string | null;
}

/**
 * The edits the answered permission cards allowed. `allow_once` allows one write; `allow_workstream` and
 * `allow_project` store a rule that allows every later one, so those stand, unless no rule was storable
 * for the card (then they allow one write, as the card says). A card the builder denied, or
 * one that names no file, allows nothing.
 */
export function cardAllowances(items: readonly InboxItemDto[]): EditAllowance[] {
  const allowed: EditAllowance[] = [];
  for (const item of items) {
    if (item.kind !== InboxKind.Permission || !ANSWERED_STATES.some((s) => s === item.state)) {
      continue;
    }
    const choice = item.answer?.choice;
    const once = choice === PermissionChoice.AllowOnce;
    if (
      !once &&
      choice !== PermissionChoice.AllowWorkstream &&
      choice !== PermissionChoice.AllowProject
    ) {
      continue;
    }
    const tool = item.detail?.['toolName'];
    const path = item.detail?.['path'];
    if (typeof tool !== 'string' || !EDIT_TOOLS.has(tool) || typeof path !== 'string') continue;
    // A choice stands only when answering the card stored a rule (`applyPermissionChoice`); one that
    // stored none, such as a sandboxed path with a glob character, behaves as allow-once.
    const summary = item.detail?.['summary'];
    const stored = typeof summary === 'string' && storableRule(tool, summary) !== undefined;
    // The inbox folds identical cards from several lanes into one, with a target for each lane; the
    // builder's answer allows each of those lanes' write, the one its own call makes.
    for (const target of item.targets) {
      const expected = allowedWriteFor(item.detail, target.workstreamId);
      allowed.push({
        cardId: item.id,
        workstreamId: target.workstreamId,
        useKey: useKey(item.id, target.workstreamId),
        path,
        standing: !once && stored,
        ...(expected === undefined ? {} : { expected }),
      });
    }
  }
  return allowed;
}

/** What names one lane's use of an allow-once card: a folded card allows one write for each lane it targets. */
export function useKey(cardId: InboxItemId, workstreamId: WorkstreamId | null): string {
  return `${cardId}\0${workstreamId ?? ''}`;
}

/** The use keys of every lane the cards target, whether or not they allow an edit. */
export function cardUseKeys(items: readonly InboxItemDto[]): string[] {
  return items.flatMap((i) => i.targets.map((t) => useKey(i.id, t.workstreamId)));
}

/** The stored rules that allow one file's edits: an edit tool's rule scoped to an absolute path. */
export function ruleAllowances(rules: readonly PermissionRuleDto[]): EditAllowance[] {
  return rules
    .filter((r) => EDIT_TOOLS.has(r.toolName) && r.pattern !== null && isAbsolute(r.pattern))
    .map((r) => ({
      cardId: null,
      workstreamId: r.workstreamId,
      useKey: null,
      path: r.pattern ?? '',
      standing: true,
    }));
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** `path` relative to the checkout `root` with `/`, whether it names the root by its link or its real path; else null. */
export function relativeIn(root: string, path: string): string | null {
  const target = resolve(root, path);
  for (const base of new Set([root, realOrSelf(root)])) {
    const rel = relative(base, target);
    if (rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
      return rel.split(sep).join('/');
    }
  }
  return null;
}

/** What every deletion's stamp starts with. */
const GONE_PREFIX = 'gone:';

/** Whether `stamp` (`writeStamp`) is a deletion's. */
export function isDeletionStamp(stamp: string): boolean {
  return stamp.startsWith(GONE_PREFIX);
}

/**
 * The stamp of a deletion: the nearest ancestor of the missing path, up to `root`, that is there, with its
 * change and modification times to the nanosecond. Adding or removing an entry in a directory changes both,
 * so a file restored and deleted again, even unseen, gives another stamp; the change time can't be set back
 * by hand. Null when not even `root` is there.
 */
function deletionStamp(root: string, path: string): string | null {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const rel = relative(root, dir);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
    try {
      const { ctimeNs, mtimeNs } = statSync(dir, { bigint: true });
      return `${GONE_PREFIX}${rel.split(sep).join('/')}:${String(ctimeNs)}:${String(mtimeNs)}`;
    } catch {
      if (rel === '') return null;
    }
  }
}

/**
 * Whether a directory between `root` and `path` (`root` itself excluded: the checkout may be reached by a
 * link) is a symlink. O_NOFOLLOW only checks the last component, so without this a lane that makes `sub` a
 * link to another directory gets 'sub/file' stamped by the content it reaches through the link. An ancestor
 * that is missing, or not a directory, is not a link: the open then fails as before.
 */
function throughSymlink(root: string, path: string): boolean {
  return lookAtAncestors(root, path) === 'link';
}

/**
 * One look at every directory between `root` (excluded, see `throughSymlink`) and `path`: 'link' when one is
 * a symlink, otherwise a string naming each one's device, inode and change time to the nanosecond (empty
 * when there is none), or null when one is missing. The change time moves when the directory is renamed,
 * swapped with a link, recreated, or has an entry added or removed, and no process can set it back, so two
 * equal strings mean none of those happened to these directories between the two looks. That was observed on
 * APFS (macOS, the data volume), including `renamex_np(RENAME_SWAP)` of a real directory with a symlink: each
 * swap moved the directory's change time, in both directions, and left its modification time alone. Other
 * filesystems were not checked, and the daemon does not check which filesystem a checkout is on. A directory
 * that can't be looked at throws: two refused looks prove nothing about what was there, so they must not read
 * as two equal looks.
 */
function lookAtAncestors(root: string, path: string): string | null {
  const rel = relative(root, path);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return '';
  const parts = rel.split(sep).slice(0, -1);
  let dir = root;
  const seen: string[] = [];
  for (const part of parts) {
    dir = resolve(dir, part);
    try {
      const at = lstatSync(dir, { bigint: true });
      if (at.isSymbolicLink()) return 'link';
      seen.push(`${String(at.dev)}.${String(at.ino)}.${String(at.ctimeNs)}`);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
  return seen.join(':');
}

/**
 * Whether `path` still leads to the file an open descriptor (`fd`, its `fstat`) is on, checked after the open
 * and the read. `throughSymlink` runs before the open, and the open runs on the thread pool, so a lane that
 * flips a directory above the file between a real directory and a link can have the open follow the link.
 * A look at the ancestors and an `lstat` of the path are separate steps, and a lane flipping a directory
 * faster than they run (by rename, which keeps the inode) can show a real directory to each look while the
 * open and the `lstat` both went through the link. So the ancestors are looked at before the open
 * (`before`, with the device, inode and change time of each), after the read, and once more after the `lstat`
 * of the path, and the answer is 'yes' only when no look saw a link and every look saw the same. A directory
 * that was swapped, renamed away and back, or recreated at any moment in between has another change time
 * whatever the timing of the flips, because each such operation moves it and it can't be set back: the
 * tests run the rename and symlink sequences on the filesystem they run on, and a `renamex_np(RENAME_SWAP)`
 * of a directory with a symlink, run by hand on APFS, moved the directory's change time on every swap (Node
 * has no `renamex_np`, so no test here runs it). 'link': a directory above the file is a link. 'moved': the
 * path is gone or names another file (a rename over it is a real write, so the read is tried again), or a
 * directory above it changed.
 *
 * The cost: adding or removing an entry in a directory above the file, such as a neighbouring file, also moves
 * its change time, so a neighbour written during the read makes this read 'moved'. `stampOrReason` reads again
 * (STAMP_ATTEMPTS times, each with fresh looks), so a one-off neighbouring write costs a second read and only
 * a directory written to throughout every attempt ends as 'changing'. A directory directly under `root` is
 * checked like any other; the files directly in `root` have no ancestor and are not affected.
 */
function descriptorIsAtPath(
  root: string,
  path: string,
  fd: { dev: bigint; ino: bigint },
  before: string | null,
): 'yes' | 'link' | 'moved' {
  const afterRead = lookAtAncestors(root, path);
  if (afterRead === 'link') return 'link';
  let at: BigIntStats;
  try {
    at = lstatSync(path, { bigint: true });
  } catch {
    return 'moved';
  }
  const last = lookAtAncestors(root, path);
  if (last === 'link') return 'link';
  if (before === null || afterRead === null || last === null) return 'moved';
  if (before !== afterRead || before !== last) return 'moved';
  return at.isFile() && at.dev === fd.dev && at.ino === fd.ino ? 'yes' : 'moved';
}

/** Whether a filesystem error says the path isn't there: not a refused look, which says nothing. */
function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * The deletion stamp for a path whose open just failed as missing, or why there is none. The failure proves
 * nothing alone: the open may have gone through a directory a lane swapped for a link to a place without the
 * file, and `deletionStamp` follows links. So it gets the proof `descriptorIsAtPath` gives a read: the ancestors
 * as they were just before the open (`before`) must be as they are once the `lstat` of the path and the stamp
 * are done. Any link at that last look is 'not-a-file'; any change is 'changing', and the next read looks again,
 * which is also how a real deletion made between the looks gets its stamp. A directory missing at both looks is
 * a real deletion too: its files are not there, however a lane flipped it meanwhile, and the stamp is the
 * nearest ancestor that is there. Refused looks throw, so they count as 'unreadable', never as gone.
 */
function stampOfMissing(
  root: string,
  path: string,
  before: string | null,
): { stamp: string } | { skip: 'not-a-file' | 'changing' | 'unreadable' } {
  try {
    lstatSync(path);
    return { skip: 'changing' };
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  const stamp = deletionStamp(root, path);
  const last = lookAtAncestors(root, path);
  if (last === 'link') return { skip: 'not-a-file' };
  if (last !== before) return { skip: 'changing' };
  return stamp === null ? { skip: 'unreadable' } : { stamp };
}

/** How many times a file that changes while it is read is read again before it counts as unstampable. */
export const STAMP_ATTEMPTS = 3;

/** The size of one read, and so of one turn of the event loop while a file is hashed. */
const STAMP_CHUNK_BYTES = 1024 * 1024;

/**
 * How long one stamp may spend reading a file, all its attempts together. A file the hash can't finish in this
 * time (a sparse file of petabytes, which costs no disk but reads as zeros at the disk's speed) is given up on
 * as 'too-large', so no file holds a step end or a checkout's batch for longer than this. At about 2 GB/s it
 * still hashes tens of gigabytes, far more than any file a builder allows an edit to.
 */
export const STAMP_BUDGET_MS = 30_000;

/**
 * One read of a regular file through a single descriptor: the file type and the metadata before and after
 * come from that descriptor (`fstat`), never from path lookups that another process could answer differently.
 * A link in a directory above the file is refused by `stampOrReason` (`throughSymlink`) before this opens it,
 * and a swap in the window between that check and the open is caught after the read (`descriptorIsAtPath`),
 * which compares the ancestors as they were just before the open with how they are after the read.
 * The open (`openForStamp`) is non-blocking, so a FIFO can't block the daemon on the open, and it refuses a
 * link at the path or at a directory on the way, so a symlink, to a file, a FIFO or nothing, is not a file,
 * and where the open itself can refuse a swapped-in directory the checks by path are a second proof. The read is
 * asynchronous, a chunk at a time, so the event loop turns between chunks, and it stops at the size the first
 * `fstat` gave: a file that keeps growing is 'changing', not endless. The result is 'not-a-file' for anything
 * but a regular file, 'changing' when the file changed while it was read, 'too-large' when `deadline` (a
 * `performance.now()` time) passed before the hash was done, and the stamp otherwise. A path the open finds
 * missing goes to `stampOfMissing`. Other errors are thrown.
 */
async function readStamp(
  root: string,
  path: string,
  deadline: number,
): Promise<{ stamp: string } | { skip: UnstampedReason }> {
  // The ancestors as they are before the open: `descriptorIsAtPath` refuses the read if any changed since.
  const ancestors = lookAtAncestors(root, path);
  if (ancestors === 'link') return { skip: 'not-a-file' };
  let fd: number;
  try {
    fd = openForStamp(root, path);
  } catch (error) {
    if (error instanceof LinkInPathError) return { skip: refusedAtOpen(root, path) };
    if (isMissing(error)) return stampOfMissing(root, path, ancestors);
    throw error;
  }
  try {
    const before = await fstatOf(fd, { bigint: true });
    if (!before.isFile()) return { skip: 'not-a-file' };
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(STAMP_CHUNK_BYTES);
    // Never past the size it started at: bytes appended meanwhile show in the size check below.
    let remaining = before.size;
    while (remaining > 0n) {
      if (performance.now() > deadline) return { skip: 'too-large' };
      const want = remaining < BigInt(chunk.length) ? Number(remaining) : chunk.length;
      const { bytesRead } = await readOf(fd, chunk, 0, want, null);
      if (bytesRead === 0) break;
      hash.update(chunk.subarray(0, bytesRead));
      remaining -= BigInt(bytesRead);
    }
    // The file changed while it was read: the content may not be the one the time and size name.
    const after = await fstatOf(fd, { bigint: true });
    if (after.mtimeNs !== before.mtimeNs || after.size !== before.size) return { skip: 'changing' };
    // The path must still lead to this descriptor, through no link: see `descriptorIsAtPath`.
    const at = descriptorIsAtPath(root, path, after, ancestors);
    if (at !== 'yes') return { skip: at === 'link' ? 'not-a-file' : 'changing' };
    return { stamp: `${String(before.mtimeNs)}:${String(before.size)}:${hash.digest('hex')}` };
  } finally {
    await closeOf(fd);
  }
}

/**
 * What an open refused for a link says about the path: 'not-a-file' when the link is still there, at the
 * path or at a directory above it. Otherwise a lane put a link there for the open and took it away again,
 * so the path is 'changing' and the next read looks again. A refused look throws: it says nothing.
 */
function refusedAtOpen(root: string, path: string): 'not-a-file' | 'changing' {
  if (lookAtAncestors(root, path) === 'link') return 'not-a-file';
  try {
    if (lstatSync(path).isSymbolicLink()) return 'not-a-file';
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  return 'changing';
}

const fstatOf = promisify(fstat);
const readOf = promisify(read);
const closeOf = promisify(close);

/**
 * Opens `path` for a stamp by `openInRoot`, which never blocks and refuses a link at the file and at every
 * folder below the root, at the open itself. The root is the checkout's real path (the checkout may be
 * reached by a link); a path outside the checkout is opened under its own folder's real path.
 */
function openForStamp(root: string, path: string): number {
  const rel = relative(root, path);
  const inside = rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  return inside
    ? openInRoot(realpathSync.native(root), rel)
    : openInRoot(realpathSync.native(dirname(path)), basename(path));
}

/**
 * What identifies the current write to a file: its modification time to the nanosecond, its size and a
 * hash of its content, so a file changed behind a restored modification time and size is another write.
 * A deletion's stamp for a file that is not there (`deletionStamp`). Null for one that can't be told apart
 * from another write: a directory or other non-file, one that can't be read, one that kept changing
 * while it was read, or one too large to read within `budgetMs`.
 * It reads the whole file, so it is called only for a path a card or an excused write names.
 */
export async function writeStamp(
  root: string,
  rel: string,
  budgetMs: number = STAMP_BUDGET_MS,
): Promise<string | null> {
  const result = await stampOrReason(root, rel, budgetMs);
  return 'stamp' in result ? result.stamp : null;
}

/**
 * Whether the file `stamp` (`writeStamp`) was taken from has the content hash `expected`, the file an allowed
 * call makes. A deletion never does: no edit call deletes its file.
 */
export function stampMatchesExpected(stamp: string, expected: string): boolean {
  return !isDeletionStamp(stamp) && stamp.split(':')[2] === expected;
}

/**
 * Why a path has no stamp: it is not a regular file, it can't be read, it kept changing while read, or it was
 * too large to read within the time budget. Like an unreadable path, a too-large one fails closed.
 */
export type UnstampedReason = 'not-a-file' | 'unreadable' | 'changing' | 'too-large';

/**
 * The stamp of `rel` (`writeStamp`), or why it has none, from one read: at most STAMP_ATTEMPTS reads of the
 * file, all within `budgetMs`, so the reason is the one that read found and never another read's.
 */
export async function stampOrReason(
  root: string,
  rel: string,
  budgetMs: number = STAMP_BUDGET_MS,
): Promise<{ stamp: string } | { reason: UnstampedReason }> {
  const path = resolve(root, rel);
  const deadline = performance.now() + budgetMs;
  for (let attempt = 0; attempt < STAMP_ATTEMPTS; attempt++) {
    try {
      if (throughSymlink(root, path)) return { reason: 'not-a-file' };
      const read = await readStamp(root, path, deadline);
      if ('stamp' in read) return read;
      if (read.skip !== 'changing') return { reason: read.skip };
    } catch {
      return { reason: 'unreadable' };
    }
  }
  return { reason: 'changing' };
}
