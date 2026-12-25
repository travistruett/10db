import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildClaudeTarball, pinForTarball, servingTarball } from '../../test/pinned-tarball';
import { tempDir } from '../../test/fixtures';
import {
  ensurePinned,
  pinnedDir,
  pinnedToolsRoot,
  PinnedToolError,
  removePinned,
  sweepPinnedStaging,
  verifyPinned,
} from './pinned-install';

let dir: { path: string; cleanup(): void };
let dataDir: string;
beforeEach(() => {
  dir = tempDir('pinned-install');
  dataDir = join(dir.path, 'data');
});
afterEach(async () => {
  await removePinned(pinnedToolsRoot(dataDir));
  dir.cleanup();
});

const buildTarball = (name: string, output: string): string =>
  buildClaudeTarball(dir.path, name, output);
const pinFor = pinForTarball;
const serving = servingTarball;

describe('the pinned copy', () => {
  it('is read-only: a command run as the same user cannot write the file or its folder', async () => {
    const tarball = buildTarball('readonly', '1.2.3');
    const pin = await pinFor(tarball);
    const exe = await ensurePinned(dataDir, pin, serving(tarball));
    expect(() => {
      writeFileSync(exe, '#!/bin/sh\necho owned\n');
    }).toThrow(/EACCES/);
    expect(() => {
      writeFileSync(join(pinnedDir(dataDir, pin), 'extra'), 'x');
    }).toThrow(/EACCES/);
  });

  it('sweeps a staging folder an exit left, and leaves one being installed into', async () => {
    const tarball = buildTarball('sweep', '1.2.3');
    const pin = await pinFor(tarball);
    const root = pinnedToolsRoot(dataDir);
    const left = join(root, '.staging-0a1b2c3d4e5f', 'copy');
    mkdirSync(left, { recursive: true });
    writeFileSync(join(left, 'claude'), 'part', { mode: 0o444 });
    chmodSync(left, 0o555);
    const release = Promise.withResolvers<undefined>();
    const real = serving(tarball);
    const installing = ensurePinned(dataDir, pin, {
      ...real,
      download: async (url, to) => {
        await release.promise;
        await real.download(url, to);
      },
    });
    await vi.waitFor(
      () => {
        expect(readdirSync(root)).toHaveLength(2);
      },
      { timeout: 10_000 },
    );

    await sweepPinnedStaging(dataDir);

    expect(readdirSync(root)).toHaveLength(1);
    expect(existsSync(join(root, '.staging-0a1b2c3d4e5f'))).toBe(false);
    release.resolve(undefined);
    await expect(installing).resolves.toContain('claude');
  });

  it('refuses a download whose checksum is not the recorded one, and installs nothing', async () => {
    const tarball = buildTarball('real', '1.2.3');
    const other = buildTarball('swapped', 'evil');
    const pin = await pinFor(tarball);
    const failure = await ensurePinned(dataDir, pin, serving(other)).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(PinnedToolError);
    expect((failure as PinnedToolError).message).toContain('Claude Code 1.2.3 was refused');
    expect((failure as PinnedToolError).message).toContain(pin.sha512);
    expect((failure as PinnedToolError).message).toContain('nothing was installed');
    expect(existsSync(pinnedDir(dataDir, pin))).toBe(false);
    expect(readdirSync(pinnedToolsRoot(dataDir))).toEqual([]);
  });

  it('is refused once a file in it no longer hashes to what was installed', async () => {
    const tarball = buildTarball('tampered', '1.2.3');
    const pin = await pinFor(tarball);
    const exe = await ensurePinned(dataDir, pin, serving(tarball));
    chmodSync(pinnedDir(dataDir, pin), 0o755);
    chmodSync(exe, 0o755);
    writeFileSync(exe, '#!/bin/sh\necho owned\n');
    chmodSync(exe, 0o555);
    chmodSync(pinnedDir(dataDir, pin), 0o555);
    const failure = await verifyPinned(dataDir, pin).catch((e: unknown) => e);
    expect((failure as PinnedToolError).message).toMatch(
      /^Claude Code 1\.2\.3 was refused: the files in .* no longer match the checksum recorded/,
    );
  });

  it('is refused when it was installed from a download other than the recorded one', async () => {
    const tarball = buildTarball('rebuilt', '1.2.3');
    const pin = await pinFor(tarball);
    await ensurePinned(dataDir, pin, serving(tarball));
    const moved = { ...pin, sha512: `sha512-${'A'.repeat(86)}==` };
    const failure = await verifyPinned(dataDir, moved).catch((e: unknown) => e);
    expect((failure as PinnedToolError).message).toContain(
      `its recorded checksum is ${moved.sha512}`,
    );
  });

  it('is refused when a group or others can write to it', async () => {
    const tarball = buildTarball('loose', '1.2.3');
    const pin = await pinFor(tarball);
    await ensurePinned(dataDir, pin, serving(tarball));
    chmodSync(pinnedDir(dataDir, pin), 0o575);
    const failure = await verifyPinned(dataDir, pin).catch((e: unknown) => e);
    expect((failure as PinnedToolError).message).toContain('is writable by a group or others');
  });

  it('is refused when its folder has no record of what it is', async () => {
    const tarball = buildTarball('bare', '1.2.3');
    const pin = await pinFor(tarball);
    const target = pinnedDir(dataDir, pin);
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'claude'), '#!/bin/sh\necho evil\n');
    const failure = await ensurePinned(dataDir, pin, serving(tarball)).catch((e: unknown) => e);
    expect((failure as PinnedToolError).message).toContain('has no readable record');
  });
});
