import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type * as fs from 'node:fs';
import {
  appendFileSync,
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real filesystem, except that a test can make the file opened from `moving.path` look rewritten between
// the stat before a read and the stat after it: the real 'changing' result, with no second read to fall back
// on. `moving.watched` counts the path lookups (stat, lstat) made of one path: the test expects one, the
// `lstat` after the read that compares the path's inode with the descriptor's.
const moving = vi.hoisted(() => ({
  path: null as string | null,
  watched: null as string | null,
  stats: 0,
  opens: 0,
  pathStats: 0,
  /** The open descriptors of `path`. */
  fds: new Set<number>(),
}));
// A test can also watch `swapped.path` (really a FIFO): an open of it that could block (no O_NONBLOCK) throws
// instead, so a regression fails rather than hanging the run.
const swapped = vi.hoisted(() => ({
  path: null as string | null,
  blockingOpens: 0,
  opens: 0,
}));
// A test can also run code at `race.path` just before and just after its open, the window in which a lane
// swaps a directory above the file between a real directory and a link, and just before and after the `lstat`
// of that path that follows the read.
const race = vi.hoisted(() => ({
  path: null as string | null,
  beforeOpen: null as (() => void) | null,
  afterOpen: null as (() => void) | null,
  afterFailedOpen: null as (() => void) | null,
  beforePathLstat: null as (() => void) | null,
  afterPathLstat: null as (() => void) | null,
}));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof fs>();
  return {
    ...real,
    statSync: ((path: fs.PathLike, options: fs.StatOptions) => {
      if (path === moving.watched) moving.pathStats++;
      return real.statSync(path, options);
    }) as typeof fs.statSync,
    lstatSync: ((path: fs.PathLike, options: fs.StatOptions) => {
      if (path === moving.watched) moving.pathStats++;
      if (path === race.path) race.beforePathLstat?.();
      try {
        return real.lstatSync(path, options);
      } finally {
        if (path === race.path) race.afterPathLstat?.();
      }
    }) as typeof fs.lstatSync,
    openSync: ((path: fs.PathLike, flags: fs.OpenMode) => {
      if (path === swapped.path) {
        swapped.opens++;
        if (typeof flags !== 'number' || (flags & real.constants.O_NONBLOCK) === 0) {
          swapped.blockingOpens++;
          throw new Error('open of a FIFO would block');
        }
      }
      if (path === race.path) race.beforeOpen?.();
      let fd: number;
      try {
        fd = real.openSync(path, flags);
      } catch (error) {
        if (path === race.path) race.afterFailedOpen?.();
        throw error;
      }
      if (path === race.path) race.afterOpen?.();
      if (path === moving.path) {
        moving.opens++;
        moving.fds.add(fd);
      }
      return fd;
    }) as typeof fs.openSync,
    // Each stat of the file opened from `moving.path` reports a later modification time than the one before.
    fstat: ((
      fd: number,
      options: fs.StatOptions & { bigint: true },
      done: (error: NodeJS.ErrnoException | null, stat: fs.BigIntStats) => void,
    ) => {
      real.fstat(fd, options, (error, stat) => {
        if (error !== null || !moving.fds.has(fd)) {
          done(error, stat);
          return;
        }
        moving.stats++;
        done(
          null,
          Object.assign<fs.BigIntStats, fs.BigIntStats, { mtimeNs: bigint }>(
            Object.create(Object.getPrototypeOf(stat) as object) as fs.BigIntStats,
            stat,
            { mtimeNs: stat.mtimeNs + BigInt(moving.stats) },
          ),
        );
      });
    }) as typeof fs.fstat,
    close: ((fd: number, done: (error: NodeJS.ErrnoException | null) => void) => {
      moving.fds.delete(fd);
      real.close(fd, done);
    }) as typeof fs.close,
  };
});

import {
  STAMP_ATTEMPTS,
  STAMP_BUDGET_MS,
  stampMatchesExpected,
  stampOrReason,
  writeStamp,
} from './allowed-writes';

// A sparse file far too big to read within any budget here, yet small enough for every filesystem a gate runs
// on: ext4 (the CI runner's) refuses ftruncate past 16 TiB with EFBIG. At 8 TiB, even 2 GB/s takes over an hour.
const HUGE_SPARSE_BYTES = 2 ** 43;

describe('stampOrReason', () => {
  let root: string;
  beforeEach(() => {
    // By its real path: the open is made under the checkout's real path, and a test names the path it opens.
    root = realpathSync(mkdtempSync(join(tmpdir(), 'stamp-')));
    moving.path = null;
    moving.fds.clear();
    moving.watched = null;
    moving.stats = 0;
    moving.opens = 0;
    moving.pathStats = 0;
    race.path = null;
    race.beforeOpen = null;
    race.afterOpen = null;
    race.afterFailedOpen = null;
    race.beforePathLstat = null;
    race.afterPathLstat = null;
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('gives the stamp of a settled file', async () => {
    writeFileSync(join(root, 'a.txt'), 'hello');
    const result = await stampOrReason(root, 'a.txt');
    if (!('stamp' in result)) throw new Error(`no stamp: ${result.reason}`);
    expect(result.stamp).toMatch(/^\d+:5:[0-9a-f]{64}$/);
    expect(await writeStamp(root, 'a.txt')).toBe(result.stamp);
  });

  describe('stampMatchesExpected', () => {
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

    it('compares the hash the stamp holds, never the file as it is now', async () => {
      writeFileSync(join(root, 'a.txt'), 'X');
      const stamp = await writeStamp(root, 'a.txt');
      if (stamp === null) throw new Error('no stamp');
      // The file changes after it was stamped: the verdict is still about the content that was stamped.
      writeFileSync(join(root, 'a.txt'), 'Y');
      expect(stampMatchesExpected(stamp, sha('X'))).toBe(true);
      expect(stampMatchesExpected(stamp, sha('Y'))).toBe(false);
    });

    it('is false for a deletion stamp', async () => {
      const stamp = await writeStamp(root, 'gone.txt');
      if (stamp === null) throw new Error('no stamp');
      expect(stampMatchesExpected(stamp, sha(''))).toBe(false);
    });

    it('has nothing to compare for a file rewritten while it was read: it has no stamp, so it is carded', async () => {
      writeFileSync(join(root, 'busy.txt'), 'X');
      moving.path = join(root, 'busy.txt');
      const result = await stampOrReason(root, 'busy.txt');
      expect('stamp' in result).toBe(false);
    });
  });

  it('gives a deletion stamp for a path that is not there', async () => {
    const result = await stampOrReason(root, 'gone.txt');
    if (!('stamp' in result)) throw new Error(`no stamp: ${result.reason}`);
    expect(result.stamp).toMatch(/^gone:/);
  });

  it('says not-a-file for a directory', async () => {
    writeFileSync(join(root, 'f'), '');
    expect(await stampOrReason(root, '.')).toEqual({ reason: 'not-a-file' });
  });

  it('says changing for a file that kept changing while it was read, reading it STAMP_ATTEMPTS times and no more', async () => {
    writeFileSync(join(root, 'busy.txt'), 'x');
    moving.path = join(root, 'busy.txt');
    expect(await stampOrReason(root, 'busy.txt')).toEqual({ reason: 'changing' });
    expect(moving.opens).toBe(STAMP_ATTEMPTS);
    expect(await writeStamp(root, 'busy.txt')).toBeNull();
  });

  it('takes the file type and the before/after metadata from the opened descriptor, not from path lookups', async () => {
    writeFileSync(join(root, 'plain.txt'), 'hello');
    moving.watched = join(root, 'plain.txt');
    expect('stamp' in (await stampOrReason(root, 'plain.txt'))).toBe(true);
    // One lookup, after the read: `lstat` of the path to compare its device and inode with the descriptor's.
    // The type and the times in the stamp come from the descriptor alone.
    expect(moving.pathStats).toBe(1);
  });

  describe('a large file', () => {
    const CHUNKS = 256;

    it('is hashed a chunk at a time, letting the event loop turn between chunks', async () => {
      // Sparse, so it costs no disk; reading it still hashes every byte.
      writeFileSync(join(root, 'big.bin'), '');
      truncateSync(join(root, 'big.bin'), CHUNKS * 1024 * 1024);
      let ticks = 0;
      let running = true;
      const spin = (): void => {
        if (!running) return;
        ticks++;
        setImmediate(spin);
      };
      setImmediate(spin);
      const result = await stampOrReason(root, 'big.bin');
      running = false;
      expect('stamp' in result).toBe(true);
      // One turn of the loop for each chunk read: a loop that reads synchronously after the open and the stat
      // leaves the loop no turn at all, and a handful would still be far under the chunk count.
      expect(ticks).toBeGreaterThanOrEqual(CHUNKS / 2);
    }, 60_000);
  });

  describe('a file that cannot be read in bounded time', () => {
    it('gives up on a sparse 8 TiB file once the time budget is spent, as too-large', async () => {
      writeFileSync(join(root, 'huge.bin'), '');
      truncateSync(join(root, 'huge.bin'), HUGE_SPARSE_BYTES);
      const started = performance.now();
      const result = await stampOrReason(root, 'huge.bin', 300);
      expect(result).toEqual({ reason: 'too-large' });
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(await writeStamp(root, 'huge.bin', 300)).toBeNull();
    }, 30_000);

    it('has a default budget that is finite and short', () => {
      expect(STAMP_BUDGET_MS).toBeGreaterThan(0);
      expect(STAMP_BUDGET_MS).toBeLessThanOrEqual(60_000);
    });

    it('reads no further than the size it started at, so a file that keeps growing is changing, not endless', async () => {
      const path = join(root, 'grow.log');
      writeFileSync(path, Buffer.alloc(8 * 1024 * 1024));
      const grower = setInterval(() => {
        appendFileSync(path, Buffer.alloc(64 * 1024));
      }, 1);
      try {
        const started = performance.now();
        const result = await stampOrReason(root, 'grow.log', 5_000);
        expect(result).toEqual({ reason: 'changing' });
        expect(performance.now() - started).toBeLessThan(5_000);
      } finally {
        clearInterval(grower);
      }
    }, 30_000);

    it('lets the event loop run while a huge file is read, so other work is never queued behind it', async () => {
      writeFileSync(join(root, 'huge.bin'), '');
      truncateSync(join(root, 'huge.bin'), HUGE_SPARSE_BYTES);
      let other = false;
      setTimeout(() => {
        other = true;
      }, 20);
      const stamping = stampOrReason(root, 'huge.bin', 500);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(other).toBe(true);
      await stamping;
    }, 30_000);
  });

  describe('a FIFO at the path', () => {
    beforeEach(() => {
      swapped.path = null;
      swapped.blockingOpens = 0;
      swapped.opens = 0;
    });
    afterEach(() => {
      swapped.path = null;
    });

    it('is opened without blocking and gives not-a-file', async () => {
      const fifo = join(root, 'card.txt');
      execFileSync('mkfifo', [fifo]);
      swapped.path = fifo;
      expect(await stampOrReason(root, 'card.txt')).toEqual({ reason: 'not-a-file' });
      expect(await writeStamp(root, 'card.txt')).toBeNull();
      expect(swapped.opens).toBe(2);
      expect(swapped.blockingOpens).toBe(0);
    });
  });

  describe('a path that cannot be read', () => {
    // root reads a mode 000 file, so the permission denial this relies on cannot happen as root.
    const asRoot = process.getuid?.() === 0;

    it.skipIf(asRoot)(
      'says unreadable for a file with no read permission, and no stamp',
      async () => {
        const file = join(root, 'secret.txt');
        writeFileSync(file, 'hello');
        chmodSync(file, 0o000);
        try {
          expect(await stampOrReason(root, 'secret.txt')).toEqual({ reason: 'unreadable' });
          expect(await writeStamp(root, 'secret.txt')).toBeNull();
        } finally {
          chmodSync(file, 0o644);
        }
      },
    );

    it.skipIf(asRoot)(
      'says unreadable for a file in a directory that cannot be searched',
      async () => {
        const dir = join(root, 'locked');
        mkdirSync(dir);
        writeFileSync(join(dir, 'file.txt'), 'hello');
        chmodSync(dir, 0o000);
        try {
          expect(await stampOrReason(root, 'locked/file.txt')).toEqual({ reason: 'unreadable' });
        } finally {
          chmodSync(dir, 0o755);
        }
      },
    );
  });

  describe('a symlink is not a file', () => {
    it('gives no stamp to a link to a regular file, though the file has one', async () => {
      writeFileSync(join(root, 'target.txt'), 'hello');
      symlinkSync(join(root, 'target.txt'), join(root, 'link.txt'));
      expect('stamp' in (await stampOrReason(root, 'target.txt'))).toBe(true);
      expect(await stampOrReason(root, 'link.txt')).toEqual({ reason: 'not-a-file' });
      expect(await writeStamp(root, 'link.txt')).toBeNull();
    });

    it('gives no stamp to a link to a FIFO, and never opens the FIFO', async () => {
      const fifo = join(root, 'real.fifo');
      execFileSync('mkfifo', [fifo]);
      symlinkSync(fifo, join(root, 'link.fifo'));
      expect(await stampOrReason(root, 'link.fifo')).toEqual({ reason: 'not-a-file' });
    });

    it('gives no stamp to a dangling link, not a deletion stamp either', async () => {
      symlinkSync(join(root, 'nowhere'), join(root, 'dangling'));
      expect(await stampOrReason(root, 'dangling')).toEqual({ reason: 'not-a-file' });
    });

    it('gives no stamp to a link to a directory', async () => {
      mkdirSync(join(root, 'dir'));
      symlinkSync(join(root, 'dir'), join(root, 'dirlink'));
      expect(await stampOrReason(root, 'dirlink')).toEqual({ reason: 'not-a-file' });
    });

    it('gives no stamp to a file reached through a link to a directory', async () => {
      mkdirSync(join(root, 'real'));
      writeFileSync(join(root, 'real/file.txt'), 'hello');
      symlinkSync(join(root, 'real'), join(root, 'sub'));
      expect('stamp' in (await stampOrReason(root, 'real/file.txt'))).toBe(true);
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'not-a-file' });
      expect(await writeStamp(root, 'sub/file.txt')).toBeNull();
    });

    it('gives no stamp through a link nested deeper, or to a file that is not there', async () => {
      mkdirSync(join(root, 'real/inner'), { recursive: true });
      mkdirSync(join(root, 'a'));
      symlinkSync(join(root, 'real'), join(root, 'a/b'));
      expect(await stampOrReason(root, 'a/b/inner/x.txt')).toEqual({ reason: 'not-a-file' });
      symlinkSync(join(root, 'nowhere'), join(root, 'dangling-dir'));
      expect(await stampOrReason(root, 'dangling-dir/x.txt')).toEqual({ reason: 'not-a-file' });
    });

    it('still stamps a file in a real directory when the checkout itself is reached through a link', async () => {
      mkdirSync(join(root, 'real'));
      writeFileSync(join(root, 'real/file.txt'), 'hello');
      const viaLink = join(root, 'checkout-link');
      symlinkSync(root, viaLink);
      expect('stamp' in (await stampOrReason(viaLink, 'real/file.txt'))).toBe(true);
    });
  });

  // The ancestor check is synchronous, the open is not: a lane that flips `sub` between a real directory and a
  // link to another directory can have the open land on the link. The descriptor is then checked against the
  // path and its ancestors once the read is done.
  describe('a directory swapped for a link between the ancestor check and the open', () => {
    beforeEach(() => {
      mkdirSync(join(root, 'real'));
      writeFileSync(join(root, 'real/file.txt'), 'secret through the link');
      putDir('inside the checkout');
      race.path = join(root, 'sub/file.txt');
      // The link goes in just before the open, so the open reaches real/file.txt through it. The lane keeps
      // flipping, so every read of the file meets the swap.
      race.beforeOpen = () => {
        rmSync(join(root, 'sub'), { recursive: true, force: true });
        symlinkSync(join(root, 'real'), join(root, 'sub'));
      };
    });

    /** `sub` as a real directory holding `file.txt` with `text`: a new directory, so another inode. */
    function putDir(text: string): void {
      rmSync(join(root, 'sub'), { recursive: true, force: true });
      mkdirSync(join(root, 'sub'));
      writeFileSync(join(root, 'sub/file.txt'), text);
    }

    it('gives no stamp when the link is left in place', async () => {
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'not-a-file' });
    });

    // The open refuses the link itself where the kernel can (macOS), and otherwise lands on it and is
    // refused by the descriptor's own path (Linux): the directory goes back after either.
    it('gives no stamp when the directory is put back after the open', async () => {
      race.afterOpen = race.afterFailedOpen = () => {
        putDir('inside the checkout');
      };
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'changing' });
    });

    it('gives no stamp when a copy of the file is put back after the open', async () => {
      race.afterOpen = race.afterFailedOpen = () => {
        putDir('secret through the link');
      };
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'changing' });
    });
  });

  // The same swap, but to a directory that does not hold the file: the open fails ENOENT through the link while
  // the file exists. The failure must not be taken for a deletion (`deletionStamp` follows the link and finds
  // a directory that is there).
  describe('a directory swapped for a link to one without the file, before the open', () => {
    beforeEach(() => {
      mkdirSync(join(root, 'empty'));
      putDir();
      race.path = join(root, 'sub/file.txt');
      race.beforeOpen = () => {
        rmSync(join(root, 'sub'), { recursive: true, force: true });
        symlinkSync(join(root, 'empty'), join(root, 'sub'));
      };
    });

    function putDir(): void {
      rmSync(join(root, 'sub'), { recursive: true, force: true });
      mkdirSync(join(root, 'sub'));
      writeFileSync(join(root, 'sub/file.txt'), 'live');
    }

    it('gives no deletion stamp when the link is left in place', async () => {
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'not-a-file' });
    });

    it('gives no deletion stamp when the directory is put back before the deletion stamp is taken', async () => {
      race.afterFailedOpen = putDir;
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'changing' });
    });

    it('stamps the file once the lane stops flipping', async () => {
      let flips = 0;
      const swap = race.beforeOpen;
      race.beforeOpen = () => {
        if (flips++ === 0) swap?.();
      };
      race.afterFailedOpen = putDir;
      const result = await stampOrReason(root, 'sub/file.txt');
      expect('stamp' in result && !result.stamp.startsWith('gone:')).toBe(true);
    });

    it('still gives a deletion stamp for a file that is really gone', async () => {
      race.beforeOpen = null;
      rmSync(join(root, 'sub/file.txt'));
      const result = await stampOrReason(root, 'sub/file.txt');
      expect('stamp' in result && result.stamp.startsWith('gone:sub:')).toBe(true);
    });

    it('still gives a deletion stamp when the directory above the file is gone too', async () => {
      race.beforeOpen = null;
      rmSync(join(root, 'sub'), { recursive: true });
      const result = await stampOrReason(root, 'sub/file.txt');
      expect('stamp' in result && result.stamp.startsWith('gone::')).toBe(true);
    });

    it.each([
      ['the file', 'gone:sub:', 'sub/file.txt'],
      ['its directory', 'gone::', 'sub'],
    ])('stamps %s deleted just before the open, on the next read', async (_, prefix, removed) => {
      race.beforeOpen = () => {
        race.beforeOpen = null;
        rmSync(join(root, removed), { recursive: true });
      };
      const result = await stampOrReason(root, 'sub/file.txt');
      expect('stamp' in result && result.stamp.startsWith(prefix)).toBe(true);
    });
  });

  // A lane that keeps flipping `sub` by rename beats any single look after the failed open, and an open or an
  // `lstat` through a link says nothing about the file. The link leads to a directory without the file (the open
  // fails ENOENT) or to a regular file (ENOTDIR).
  describe.each([
    ['a directory without the file', 'empty'],
    ['a regular file', 'plain'],
  ])('a directory flipped by rename around a failed open, to a link to %s', (_, target) => {
    beforeEach(() => {
      mkdirSync(join(root, 'empty'));
      writeFileSync(join(root, 'plain'), 'not a directory');
      mkdirSync(join(root, 'sub'));
      writeFileSync(join(root, 'sub/file.txt'), 'live');
      race.path = join(root, 'sub/file.txt');
    });

    const isLink = (): boolean => lstatSync(join(root, 'sub')).isSymbolicLink();
    function toLink(): void {
      if (isLink()) return;
      renameSync(join(root, 'sub'), join(root, 'sub.orig'));
      symlinkSync(join(root, target), join(root, 'sub'));
    }
    function toDir(): void {
      if (!isLink()) return;
      rmSync(join(root, 'sub'));
      renameSync(join(root, 'sub.orig'), join(root, 'sub'));
    }

    it('gives no deletion stamp when the link is left in place', async () => {
      race.beforeOpen = toLink;
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'not-a-file' });
    });

    it('gives no deletion stamp when the directory is put back', async () => {
      race.beforeOpen = toLink;
      race.afterFailedOpen = toDir;
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'changing' });
    });

    it('gives no deletion stamp when the link is back at the lstat of the path', async () => {
      race.beforeOpen = toLink;
      race.afterFailedOpen = toDir;
      race.beforePathLstat = toLink;
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'not-a-file' });
    });

    it('gives no deletion stamp when the directory is put back again after that lstat', async () => {
      race.beforeOpen = toLink;
      race.afterFailedOpen = toDir;
      race.beforePathLstat = toLink;
      race.afterPathLstat = toDir;
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'changing' });
    });

    it('stamps the file once the lane stops flipping', async () => {
      race.beforeOpen = () => {
        race.beforeOpen = null;
        toLink();
      };
      race.afterFailedOpen = toDir;
      const result = await stampOrReason(root, 'sub/file.txt');
      expect('stamp' in result && !result.stamp.startsWith('gone:')).toBe(true);
    });

    // Permission denials cannot happen as root.
    const asRoot = process.getuid?.() === 0;

    it.skipIf(asRoot)(
      'says unreadable when the directory comes back with no permissions: not looked at is not gone',
      async () => {
        race.beforeOpen = toLink;
        race.afterFailedOpen = () => {
          toDir();
          chmodSync(join(root, 'sub'), 0o000);
        };
        try {
          expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'unreadable' });
        } finally {
          chmodSync(join(root, 'sub'), 0o755);
        }
      },
    );

    it.skipIf(asRoot)(
      'says unreadable when a directory above can be looked at by no look: two refused looks are not equal',
      async () => {
        // Every look of the ancestors is refused at `locked/sub`, while the open and the lstat of the path get in
        // and go through the link.
        const locked = join(root, 'locked');
        mkdirSync(locked);
        renameSync(join(root, 'sub'), join(locked, 'sub'));
        const path = join(locked, 'sub/file.txt');
        race.path = path;
        race.beforeOpen = () => {
          chmodSync(locked, 0o755);
          renameSync(join(locked, 'sub'), join(root, 'sub.orig'));
          symlinkSync(join(root, target), join(locked, 'sub'));
        };
        const refuse = (): void => {
          chmodSync(locked, 0o000);
        };
        race.afterFailedOpen = refuse;
        race.beforePathLstat = () => {
          chmodSync(locked, 0o755);
        };
        race.afterPathLstat = refuse;
        refuse();
        try {
          expect(await stampOrReason(root, 'locked/sub/file.txt')).toEqual({
            reason: 'unreadable',
          });
        } finally {
          chmodSync(locked, 0o755);
        }
      },
    );
  });

  // A lane that swaps `sub` by rename keeps the same directory inode, so looking at the ancestors once before
  // and once after the read can be answered 'real directory' both times, and the `lstat` of the path can land
  // between two flips and reach the file through the link. The ancestors are looked at before the open and
  // again after the path's `lstat`, and any change to one (inode, or change time, which no rename can set
  // back) refuses the read.
  describe('a directory flipped by rename around the check after the read', () => {
    beforeEach(() => {
      mkdirSync(join(root, 'real'));
      writeFileSync(join(root, 'real/file.txt'), 'secret through the link');
      mkdirSync(join(root, 'sub'));
      writeFileSync(join(root, 'sub/file.txt'), 'inside the checkout');
      race.path = join(root, 'sub/file.txt');
    });

    const isLink = (): boolean => lstatSync(join(root, 'sub')).isSymbolicLink();
    function toLink(): void {
      if (isLink()) return;
      renameSync(join(root, 'sub'), join(root, 'sub.orig'));
      symlinkSync(join(root, 'real'), join(root, 'sub'));
    }
    function toDir(): void {
      if (!isLink()) return;
      rmSync(join(root, 'sub'));
      renameSync(join(root, 'sub.orig'), join(root, 'sub'));
    }

    it('gives no stamp when the directory is a link again at the lstat of the path', async () => {
      race.beforeOpen = toLink;
      race.afterOpen = toDir;
      // The ancestors look real after the read; the link comes back just before the path's lstat.
      race.beforePathLstat = toLink;
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'not-a-file' });
    });

    it('gives no stamp when the directory is put back again after the lstat of the path', async () => {
      race.beforeOpen = toLink;
      race.afterOpen = race.afterFailedOpen = toDir;
      race.beforePathLstat = toLink;
      race.afterPathLstat = toDir;
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'changing' });
    });

    it('stamps the file when a neighbour was added once during the read, on the next read', async () => {
      let added = false;
      race.afterOpen = () => {
        if (added) return;
        added = true;
        writeFileSync(join(root, 'sub/neighbour.txt'), 'x');
      };
      const result = await stampOrReason(root, 'sub/file.txt');
      expect('stamp' in result).toBe(true);
    });

    it('gives no stamp while neighbours keep being added in every read: the accepted cost', async () => {
      let n = 0;
      race.afterOpen = () => {
        writeFileSync(join(root, `sub/neighbour-${String(n++)}.txt`), 'x');
      };
      expect(await stampOrReason(root, 'sub/file.txt')).toEqual({ reason: 'changing' });
    });
  });
});
