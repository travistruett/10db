import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { ENV_NAME_DENIES, OpenReadsScope, type LaneSandboxSpec } from '../sandbox';
import { lanePermissions } from './codex-lane-permissions';

let root: TempDir;
let home: string;
let checkout: string;

beforeEach(() => {
  root = tempDir('codex-perms');
  const base = realpathSync(root.path);
  home = join(base, 'home');
  checkout = join(base, 'checkout');
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true });
  mkdirSync(checkout);
});

afterEach(() => {
  root.cleanup();
});

/** A lane profile as the lane sandbox builds it, with only what these rows read. */
function spec(
  allowRead: readonly string[],
  denyWrite: readonly string[] = [],
  secretPatterns: readonly string[] = [],
): LaneSandboxSpec {
  const settings = {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    allowAppleEvents: false,
    autoAllowBashIfSandboxed: false,
    filesystem: {
      denyRead: ['/', join(home, '.claude')],
      allowRead: ['/usr', checkout, ...allowRead],
      allowWrite: [join(root.path, 'tmp')],
      denyWrite: [...denyWrite],
    },
    network: {
      allowedDomains: [],
      allowMachLookup: ['com.apple.FSEvents'],
      allowUnixSockets: [],
    },
    credentials: { envVars: [] },
  } satisfies LaneSandboxSpec['settings'];
  return {
    settings,
    checkout,
    env: {},
    shellEnv: {},
    disallowedTools: [],
    secretPatterns,
    openReads: null,
    closedSettings: null,
    askRules: [],
  };
}

function filesystem(
  allowRead: readonly string[],
  denyWrite: readonly string[] = [],
  secretPatterns: readonly string[] = [],
): Record<string, unknown> {
  const lane = lanePermissions(spec(allowRead, denyWrite, secretPatterns))['lane'];
  if (typeof lane !== 'object' || lane === null || !('filesystem' in lane))
    throw new Error('no lane');
  const fs = lane.filesystem;
  if (typeof fs !== 'object' || fs === null) throw new Error('no filesystem');
  return { ...fs };
}

describe('lanePermissions and the setup reads', () => {
  it('opens a setup read under a denied root and keeps the root denied', () => {
    const skills = join(home, '.claude', 'skills');
    const entries = filesystem([skills]);
    expect(entries[skills]).toBe('read');
    expect(entries[join(home, '.claude')]).toBe('deny');
  });

  it('a collapsed setup of 200 skills adds at most 25 entries', () => {
    const outside = Array.from({ length: 20 }, (_, i) => {
      const dir = join(root.path, 'outside', `l${String(i)}`);
      mkdirSync(dir, { recursive: true });
      return realpathSync(dir);
    });
    const plain = Object.keys(filesystem([])).length;
    const withSetup = Object.keys(filesystem([join(home, '.claude', 'skills'), ...outside])).length;
    expect(withSetup - plain).toBeLessThanOrEqual(25);
  });

  // A chat's profile: writable while its turn holds Your folder, with git state read-only; read-only while it doesn't.
  it.each([
    {
      name: 'a writing chat: the checkout writes and its git state only reads',
      denyWrite: () => [join(checkout, '.git')],
      expected: () => ({
        [checkout]: 'write',
        [join(checkout, '.git')]: 'read',
        [join(checkout, '.agents')]: 'write',
      }),
    },
    {
      name: 'a reading chat: the whole checkout only reads',
      denyWrite: () => [checkout],
      expected: () => ({ [checkout]: 'read' }),
    },
  ])('maps $name', ({ denyWrite, expected }) => {
    mkdirSync(join(checkout, '.git'));
    mkdirSync(join(checkout, '.agents'));
    expect(filesystem([], denyWrite())).toMatchObject(expected());
  });

  // Value: protects=a read-only session whose checkout lies under a denied root (a second opinion's
  // context folder, under 10db's data dir) only reads it on Codex; fails_when=the checkout's write
  // grant outlives its denyWrite because the path sits under a denyRead root; why_new=sandbox core;
  // no_claim=that Codex's kernel applies the entry.
  it('maps a read-only checkout under a denied root to read', () => {
    checkout = join(home, '.claude', 'second-opinions', 'sop_1');
    mkdirSync(checkout, { recursive: true });
    const entries = filesystem([], [checkout]);
    expect(entries[checkout]).toBe('read');
    expect(entries[join(home, '.claude')]).toBe('deny');
  });
});

describe('lanePermissions and the checkout .agents', () => {
  it('gives a read-only lane no write on .agents', () => {
    mkdirSync(join(checkout, '.agents'));
    expect(filesystem([], [checkout])[join(checkout, '.agents')]).toBeUndefined();
  });

  it('gives a symlinked .agents no write', () => {
    const outside = join(dirname(checkout), 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(checkout, '.agents'));
    const fs = filesystem([]);
    expect(fs[join(checkout, '.agents')]).toBeUndefined();
    expect(fs[realpathSync(outside)]).toBeUndefined();
  });
});

describe('lanePermissions and the toolchain listings', () => {
  // Escaped bug: every mise shim in a Codex lane failed with `Operation not permitted`, since the
  // profile dropped the listing patterns and mise lists its installs dir on every command.
  it('opens a listed dir and denies what under it the Claude profile keeps closed', () => {
    const installs = join(home, '.local', 'share', 'mise', 'installs');
    const tool = join(installs, 'node');
    const version = join(tool, '26.13.0');
    for (const dir of ['bin', 'etc', 'lib']) mkdirSync(join(version, dir), { recursive: true });
    mkdirSync(join(installs, 'empty', 'inside'), { recursive: true });
    writeFileSync(join(installs, '.mise-installs.toml'), '');
    writeFileSync(join(tool, '.mise.backend.toml'), '');
    writeFileSync(join(version, 'notes.txt'), '');
    symlinkSync(join(home, '.rustup'), join(tool, 'linked'));
    // The two patterns the lane profile lists `installs` with (`listingGrant`, `childListingGrant`).
    const listings = [`${installs.slice(0, -1)}[s]`, `${installs}/*`];
    const reads = [join(version, 'bin'), join(version, 'lib')];

    const entries = filesystem([...listings, ...reads]);

    expect(entries).toMatchObject({
      [installs]: 'read',
      [join(version, 'bin')]: 'read',
      [join(version, 'etc')]: 'deny',
      [join(version, 'notes.txt')]: 'deny',
      [join(tool, '.mise.backend.toml')]: 'deny',
      [join(installs, 'empty', 'inside')]: 'deny',
    });
    const listable = [tool, version, join(installs, 'empty')];
    for (const path of [join(installs, '.mise-installs.toml'), ...listable, join(tool, 'linked')])
      expect(entries).not.toHaveProperty([path]);
    expect(Object.keys(entries).some((key) => key.includes('*') || key.includes('['))).toBe(false);
    // The read patterns that open the same versions and tool files give Codex the same paths.
    const literal = filesystem([
      ...listings,
      ...reads,
      join(tool, '.mise.backend.toml'),
      join(tool, 'linked'),
    ]);
    expect(
      filesystem([...listings, `${installs}/*/*`, `${installs}/*/*/[b]**`, join(version, 'lib')]),
    ).toEqual(literal);
    expect(literal[join(tool, '.mise.backend.toml')]).toBe('read');
  });

  it("denies every version's etc, what lies in it and its builtin npmrc by glob, so a later version's stay closed", () => {
    const installs = join(home, '.local', 'share', 'mise', 'installs');
    mkdirSync(join(installs, 'node'), { recursive: true });
    const entries = filesystem(
      [`${installs.slice(0, -1)}[s]`, `${installs}/*`],
      [],
      [`${installs}/*/*/etc`, `${installs}/*/*/lib/node_modules/npm/npmrc`],
    );
    expect(entries).toMatchObject({
      [installs]: 'read',
      [`${installs}/*/*/[Ee][Tt][Cc]`]: 'deny',
      [`${installs}/*/*/[Ee][Tt][Cc]/*`]: 'deny',
      [`${installs}/*/*/[Ll][Ii][Bb]/[Nn][Oo][Dd][Ee]_[Mm][Oo][Dd][Uu][Ll][Ee][Ss]/[Nn][Pp][Mm]/[Nn][Pp][Mm][Rr][Cc]`]:
        'deny',
    });
  });
});

describe('lanePermissions and an open chat', () => {
  // A chat's `machine` profile has no `/` deny: the Mac reads but its denies, which Codex gets as paths and globs.
  it('opens the machine, keeps secrets and closed regions denied, and adds no read over a sibling', () => {
    const sibling = join(dirname(checkout), 'sibling');
    mkdirSync(sibling);
    const template = join(checkout, '.env.example');
    const skills = join(home, '.claude', 'skills');
    const store = join(home, '.ssh');
    const library = join(home, 'Library');
    const closed = spec([]);
    const open: LaneSandboxSpec = {
      ...closed,
      settings: {
        ...closed.settings,
        filesystem: {
          ...closed.settings.filesystem,
          denyRead: [
            ...ENV_NAME_DENIES,
            join(home, '.claude'),
            store,
            library,
            join(sibling, '.env'),
          ],
          allowRead: [skills, template],
        },
      },
      openReads: {
        scope: OpenReadsScope.Machine,
        projects: [],
        secretFiles: [join(sibling, '.env')],
        credentialStores: [store],
        closedRegions: [library],
        templates: [template],
      },
      closedSettings: closed.settings,
    };
    const entries = (sandbox: LaneSandboxSpec): Record<string, unknown> => {
      const lane = lanePermissions(sandbox)['lane'];
      if (typeof lane !== 'object' || lane === null || !('filesystem' in lane))
        throw new Error('no lane');
      return { ...(lane.filesystem as Record<string, unknown>) };
    };
    const fs = entries(open);
    expect(fs[':root']).toBe('read');
    expect(fs['/**/.[Ee][Nn][Vv]*']).toBe('deny');
    expect(fs['/**/.[Ee][Nn][Vv]*/*']).toBe('deny');
    expect(fs['/**/.[Dd][Ee][Vv].[Vv][Aa][Rr][Ss]*']).toBe('deny');
    expect(fs[store]).toBe('deny');
    expect(fs[library]).toBe('deny');
    expect(fs[join(sibling, '.env')]).toBe('deny');
    expect(fs[skills]).toBe('read');
    // Codex's deny glob beats a read of a template, so none is granted; a plain allow adds nothing.
    expect(fs[template]).toBeUndefined();
    expect(entries(closed)[':root']).toBeUndefined();
  });
});
