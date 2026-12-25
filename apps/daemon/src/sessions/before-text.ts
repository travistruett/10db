import { closeSync, fstatSync, lstatSync, readSync, realpathSync, type Stats } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { openInRoot } from './open-in-root';
import { errorCode } from '../error-code';

/** The largest file whose previous text an edit card shows. */
export const BEFORE_TEXT_MAX_BYTES = 1_048_576;

/** A file's text before an edit; `absent` is a file that doesn't exist yet, `unread` one 10db won't read. */
export type BeforeText =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unread' };

const UNREAD: BeforeText = { kind: 'unread' };
const ABSENT: BeforeText = { kind: 'absent' };

const within = (root: string, path: string): boolean =>
  path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/** Reads the whole of a descriptor's file, up to `size` bytes. */
function readAll(fd: number, size: number): string {
  const buffer = Buffer.alloc(size);
  let filled = 0;
  while (filled < size) {
    const read = readSync(fd, buffer, filled, size - filled, filled);
    if (read === 0) break;
    filled += read;
  }
  return buffer.subarray(0, filled).toString('utf8');
}

/**
 * A file's text as it is before an agent writes it (sessions spec §11). It is read only when it is a
 * regular file inside the checkout with one link, through a descriptor opened without following a
 * link, and only when its folder still resolves to where it did before the read. Never throws.
 */
export function readCheckoutText(checkout: string, path: string): BeforeText {
  try {
    // The native call gives the name the volume stores, so a path differing only in case can't pass the
    // comparison by its spelling.
    const realCheckout = realpathSync.native(checkout);
    const checkoutDev = lstatSync(realCheckout).dev;
    const absolute = isAbsolute(path) ? path : join(checkout, path);
    const parent = dirname(absolute);
    let realParent: string;
    try {
      realParent = realpathSync.native(parent);
    } catch (error) {
      return errorCode(error) === 'ENOENT' ? ABSENT : UNREAD;
    }
    if (!within(realCheckout, realParent)) return UNREAD;
    // The file is named from its real folder, never by the path as given.
    const target = join(realParent, basename(absolute));
    let seen: Stats;
    try {
      seen = lstatSync(target);
    } catch (error) {
      return errorCode(error) === 'ENOENT' ? ABSENT : UNREAD;
    }
    if (!seen.isFile()) return UNREAD;
    // Opened by its spelling under the checkout's real path, refusing a link anywhere on the way:
    // a folder swapped for a link and back between the path checks is never read through.
    const spelled = [checkout, realCheckout].find((root) => within(root, absolute));
    if (spelled === undefined) return UNREAD;
    let fd: number;
    try {
      // Non-blocking, so a FIFO swapped in after the lstat opens at once instead of waiting for a
      // writer and holding the event loop; the fstat below refuses it.
      fd = openInRoot(realCheckout, relative(spelled, absolute));
    } catch {
      return UNREAD;
    }
    let text: string;
    try {
      const opened = fstatSync(fd);
      if (
        !opened.isFile() ||
        opened.size > BEFORE_TEXT_MAX_BYTES ||
        opened.dev !== seen.dev ||
        opened.ino !== seen.ino ||
        opened.dev !== checkoutDev ||
        // A hard link inside the checkout to a file outside it shares the inode the lstat saw.
        opened.nlink !== 1
      )
        return UNREAD;
      text = readAll(fd, opened.size);
    } finally {
      closeSync(fd);
    }
    // A folder swapped to a link and back between the checks would otherwise go unseen.
    if (realpathSync.native(parent) !== realParent) return UNREAD;
    return { kind: 'text', text };
  } catch {
    return UNREAD;
  }
}
