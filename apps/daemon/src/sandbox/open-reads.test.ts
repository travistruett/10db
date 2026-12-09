import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
