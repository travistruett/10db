import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDirectoryListings } from './directory-listings';
import { dockerAccess } from './docker-access';
import { openReadsFor, OpenReadsScope, withGrantedSecrets, type OpenReads } from './open-reads';

let root: string;
let home: string;
let checkout: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'open-reads-')));
  home = join(root, 'home');
  checkout = join(root, 'repo');
  mkdirSync(home);
  mkdirSync(checkout);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function machineReads(): Promise<OpenReads> {
  const found = await openReadsFor({
    checkout,
    projects: [checkout],
    home,
    scope: OpenReadsScope.Machine,
    needed: [home, checkout],
  });
  if (found.kind !== 'open') throw new Error(`closed: ${found.why}`);
  return found.reads;
}

describe('openReadsFor', () => {
  it('denies a template that links to a secret, and keeps one that links to a template', async () => {
    const env = join(checkout, '.env');
    writeFileSync(env, 'TOKEN=x');
    symlinkSync(env, join(checkout, '.env.example'));
    writeFileSync(join(checkout, '.env.sample'), 'TOKEN=');
    symlinkSync(join(checkout, '.env.sample'), join(checkout, '.env.template'));
    const reads = await machineReads();
    expect
      .soft(reads.templates)
      .toEqual([join(checkout, '.env.sample'), join(checkout, '.env.template')]);
    expect.soft(reads.secretFiles).toEqual([env, join(checkout, '.env.example')]);
  });

  /** Two chats' starts over one set of remembered listings: the secrets each finds and the folders it lists. */
  function chatsSharing(now: () => number, limit?: number) {
    let listed: string[] = [];
    const list = createDirectoryListings({
      now,
      ...(limit === undefined ? {} : { limit }),
      list: async (dir) => {
        listed.push(dir);
        return readdir(dir, { withFileTypes: true });
      },
    });
    return async (projects: readonly string[]) => {
      listed = [];
      const found = await openReadsFor({
        checkout,
        projects,
        home,
        scope: OpenReadsScope.Projects,
        needed: [home, checkout],
        list,
      });
      if (found.kind !== 'open') throw new Error(`closed: ${found.why}`);
      return { secrets: found.reads.secretFiles, listed };
    };
  }

  it('finds a .env added to another project between two chats, listing only the folder it changed', async () => {
    const sibling = join(root, 'sibling');
    const nested = join(sibling, 'apps', 'web');
    mkdirSync(nested, { recursive: true });
    mkdirSync(join(sibling, 'docs'));
    // Long enough after the folders were made for their listings to be kept.
    const startChat = chatsSharing(() => Date.now() + 10_000);
    const first = await startChat([checkout, sibling]);
    expect(first.listed).toHaveLength(5);
    const env = join(nested, '.env');
    const before = statSync(nested, { bigint: true }).mtimeNs;
    // Made again until a coarse file-system clock has moved on from the folder's own making.
    await vi.waitFor(
      () => {
        rmSync(env, { force: true });
        writeFileSync(env, 'TOKEN=x');
        expect(statSync(nested, { bigint: true }).mtimeNs).not.toBe(before);
      },
      { timeout: 5_000 },
    );
    expect(await startChat([checkout, sibling])).toEqual({ secrets: [env], listed: [nested] });
  });

  it('lists a folder again while it changed too recently for its timestamps to tell', async () => {
    const startChat = chatsSharing(Date.now);
    await startChat([checkout]);
    expect((await startChat([checkout])).listed).toEqual([checkout]);
  });

  it('keeps the folders it remembers when the projects hold more than the limit', async () => {
    const sibling = join(root, 'sibling');
    mkdirSync(join(sibling, 'apps', 'web'), { recursive: true });
    mkdirSync(join(sibling, 'docs'));
    const startChat = chatsSharing(() => Date.now() + 10_000, 3);
    // Counts, not folders: the walk is concurrent, so which three are remembered is not fixed.
    expect((await startChat([checkout, sibling])).listed).toHaveLength(5);
    expect((await startChat([checkout, sibling])).listed).toHaveLength(2);
    expect((await startChat([checkout, sibling])).listed).toHaveLength(2);
  });

  it('gives the place of folders no chat walked for a day to the ones walked now', async () => {
    const sibling = join(root, 'sibling');
    const other = join(root, 'other');
    mkdirSync(sibling);
    mkdirSync(other);
    let ahead = 10_000;
    const startChat = chatsSharing(() => Date.now() + ahead, 2);
    await startChat([checkout, sibling]);
    ahead += 25 * 60 * 60 * 1000;
    await startChat([checkout, other]);
    expect((await startChat([checkout, other])).listed).toEqual([]);
  });
});

describe('withGrantedSecrets', () => {
  it.each([
    ['exists', true],
    ['is not made yet', false],
  ])("leaves a linked ~/.docker's config open under both spellings when it %s", async (_, made) => {
    const real = join(home, 'dotfiles', 'docker');
    mkdirSync(real, { recursive: true });
    if (made) writeFileSync(join(real, 'config.json'), '{}');
    symlinkSync(real, join(home, '.docker'));
    const docker = dockerAccess(home, {});
    const reads = await withGrantedSecrets(await machineReads(), {
      grants: [],
      regions: [],
      reads: docker.reads,
    });
    const spellings = [join(home, '.docker', 'config.json'), join(real, 'config.json')];
    expect.soft(docker.reads).toEqual(expect.arrayContaining(spellings));
    expect.soft(reads.credentialStores.filter((store) => spellings.includes(store))).toEqual([]);
  });
});
