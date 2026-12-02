import { DEFAULT_HAZARDS, mintId, WHOLE_PROJECT_PAGE } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  bulkFoldKey,
  findClaimed,
  findForeignClaimWrites,
  findStrays,
  findWrittenUnderClaims,
  isAlwaysIgnored,
  isLefthookChecksum,
  isSensitivePath,
  changedConfigKeys,
  strayFoldKey,
} from './strays';

const project = {
  areas: [
    { name: 'api', globs: ['src/api/**'] },
    { name: 'ui', globs: ['src/ui/**'] },
  ],
  hazards: [...DEFAULT_HAZARDS],
};

describe('isAlwaysIgnored', () => {
  it.each([
    ['.git/index', true],
    ['.git/objects/ab/cdef', true],
    ['.git/refs/heads/main', true],
    ['.git/COMMIT_EDITMSG', true],
    ['.git/config', false],
    ['.git/hooks', false],
    ['.git/hooks/pre-commit', false],
    ['.git/info/exclude', false],
    ['.git/info/refs', true],
    ['.git/modules/lib/hooks/pre-commit', false],
    ['.GIT/hooks/pre-commit', false],
    ['.git/modules/lib/info/refs', true],
    ['.DS_Store', true],
    ['docs/.DS_Store', true],
    ['node_modules/react/index.js', false],
    ['src/node_modules/index.js', false],
    ['docs/.git/payload', false],
    ['src/git/index.ts', false],
    ['docs/node_modules.md', false],
  ])('%s → %s', (rel, expected) => {
    expect(isAlwaysIgnored(rel)).toBe(expected);
  });
});

describe('isSensitivePath', () => {
  it.each([
    ['.env', true],
    ['.env.local', true],
    ['apps/daemon/.env', true],
    ['.mcp.json', true],
    ['.claude/settings.local.json', true],
    ['.codex/config.toml', true],
    ['.git/config', true],
    ['.git/config.worktree', true],
    ['.git/worktrees/feat/config.worktree', true],
    ['.git/worktrees/feat/HEAD', false],
    ['.git/hooks/pre-commit', true],
    ['.git/info/exclude', true],
    ['.git/info/refs', false],
    ['.git/info/refs/exclude', true],
    ['.git/info/refs.lock', true],
    ['.git/objects/pack/.env', true],
    ['.git/index', false],
    ['dist/x.js', false],
    ['docs/environment.md', false],
    ['.claude', true],
    ['.codex', true],
    ['.git/hooks', true],
    ['.git/info', true],
    ['.claudex', false],
    ['.git/information', false],
    ['.claude/.cc-writes', true],
    ['.claude/.cc-writes/settings.local.json.tmp', false],
    ['.claude/.cc-writesx', true],
    ['.claude/x/.cc-writes', true],
    ['.codex/.cc-writes', true],
    ['.claude/hooks/.claude/.cc-writes', true],
    ['.claude/hooks/.claude/.cc-writes/settings.local.json.tmp', false],
    ['.claude/hooks/.claude/settings.json', true],
    ['.claude/hooks/.claude/.cc-writesx', true],
    ['.git/modules/lib/hooks/pre-commit', true],
    ['.git/modules/vendor/lib/hooks/pre-commit', true],
    ['.git/worktrees/feat/modules/lib/hooks/post-checkout', true],
    ['.git/modules/lib/config', true],
    ['.git/worktrees/feat/config', true],
    ['.git/modules/lib/info/exclude', true],
    ['.git/HOOKS/pre-commit', true],
    ['.Git/Config', true],
    ['.git/INFO/refs', true],
    ['.Claude/settings.json', true],
    ['.ENV', true],
    ['.git/modules/lib/info/refs', false],
    ['.git/modules/lib/objects/info/packs', false],
    ['.git/modules/lib/objects/info/commit-graph', false],
    ['.git/modules/lib/objects/pack/pack-1.idx', false],
    ['.git/modules/lib/logs/HEAD', false],
    ['.git/modules/hooks/HEAD', false],
    ['.git/hooks/pre-commit.sample', false],
  ])('%s → %s', (rel, expected) => {
    expect(isSensitivePath(rel)).toBe(expected);
  });
});

describe('findForeignClaimWrites', () => {
  const a = mintId('Workstream');
  const b = mintId('Workstream');
  const api = { kind: 'area' as const, name: 'api' };
  const ui = { kind: 'area' as const, name: 'ui' };
  it.each([
    [
      'inside an idle holder claim',
      ['src/ui/a.tsx'],
      [
        { id: a, running: true, claims: [api] },
        { id: b, running: false, claims: [ui] },
      ],
      [{ path: 'src/ui/a.tsx', holders: [b] }],
    ],
    [
      'inside a running holder claim',
      ['src/api/a.ts'],
      [
        { id: a, running: true, claims: [api] },
        { id: b, running: true, claims: [ui] },
      ],
      [],
    ],
    [
      'inside the only running claim',
      ['src/api/a.ts'],
      [{ id: a, running: true, claims: [api] }],
      [],
    ],
    ['inside an unclaimed area', ['README.md'], [{ id: a, running: true, claims: [api] }], []],
  ])('%s', (_name, paths, holders, expected) => {
    expect(findForeignClaimWrites(paths, project, holders)).toEqual(expected);
  });

  it.each([
    ['a covering holder that wrote it and has stopped running', [a, b], []],
    [
      'only a lane that holds no covering claim wrote it',
      [a],
      [{ path: 'src/ui/a.tsx', holders: [b] }],
    ],
    ['nobody was running when it was written', [], [{ path: 'src/ui/a.tsx', holders: [b] }]],
  ])('judged by who wrote it: %s', (_name, writers, expected) => {
    const holders = [
      { id: a, running: true, claims: [api] },
      { id: b, running: false, claims: [ui] },
    ];
    expect(
      findForeignClaimWrites(['src/ui/a.tsx'], project, holders, () => new Set(writers)),
    ).toEqual(expected);
  });
});

describe('findStrays', () => {
  it.each([
    ['inside a held area', ['src/api/a.ts'], [{ kind: 'area' as const, name: 'api' }], []],
    [
      'in an area nobody holds',
      ['src/ui/a.tsx'],
      [{ kind: 'area' as const, name: 'api' }],
      ['src/ui/a.tsx'],
    ],
    ['outside every area', ['README.md'], [{ kind: 'area' as const, name: 'api' }], ['README.md']],
    [
      'a hazard file without the hazard claim',
      ['package.json'],
      [{ kind: 'area' as const, name: 'api' }],
      ['package.json'],
    ],
    [
      'a hazard file with the hazard claim',
      ['package.json'],
      [{ kind: 'hazard' as const, name: 'deps' }],
      [],
    ],
    ['no claims at all', ['src/api/a.ts'], [], ['src/api/a.ts']],
  ])('%s', (_name, paths, claims, expected) => {
    expect(findStrays(paths, project, claims)).toEqual(expected);
  });
});

describe('findStrays in a pass of one', () => {
  const whole = { areas: [WHOLE_PROJECT_PAGE], hazards: [...DEFAULT_HAZARDS] };
  const page = [{ kind: 'area' as const, name: WHOLE_PROJECT_PAGE.name }];
  it.each([
    ['a source file with the whole page held', ['src/a.ts'], page, []],
    ['an unclaimed hazard’s file', ['package.json'], page, ['package.json']],
    [
      'a hazard file with its claim',
      ['package.json'],
      [...page, { kind: 'hazard' as const, name: 'deps' }],
      [],
    ],
  ])('%s', (_name, paths, claims, expected) => {
    expect(findStrays(paths, whole, claims)).toEqual(expected);
  });
});

describe('findClaimed', () => {
  it.each([
    [
      'inside a held area',
      ['src/api/a.ts', 'src/ui/a.tsx'],
      [{ kind: 'area' as const, name: 'api' }],
      ['src/api/a.ts'],
    ],
    ['in an area nobody holds', ['src/ui/a.tsx'], [{ kind: 'area' as const, name: 'api' }], []],
    ['outside every area', ['README.md'], [{ kind: 'area' as const, name: 'api' }], []],
    [
      'a hazard file with the hazard claim',
      ['package.json'],
      [{ kind: 'hazard' as const, name: 'deps' }],
      ['package.json'],
    ],
    [
      'a hazard file without the hazard claim',
      ['package.json'],
      [{ kind: 'area' as const, name: 'api' }],
      [],
    ],
    ['no claims at all', ['src/api/a.ts'], [], []],
  ])('%s', (_name, paths, claims, expected) => {
    expect(findClaimed(paths, project, claims)).toEqual(expected);
  });

  it('partitions the paths with findStrays, so no path is both or neither', () => {
    const paths = ['src/api/a.ts', 'src/ui/a.tsx', 'package.json', 'README.md'];
    const claims = [{ kind: 'area' as const, name: 'api' }];
    const claimed = findClaimed(paths, project, claims);
    const strays = findStrays(paths, project, claims);
    expect([...claimed, ...strays].sort()).toEqual([...paths].sort());
  });
});

describe('fold keys', () => {
  it('folds per path and per project', () => {
    const id = mintId('Project');
    expect(strayFoldKey(id, 'docs/a.md')).toBe(`stray-write:${id}:docs/a.md`);
    expect(bulkFoldKey(id)).toBe(`stray-write:${id}:bulk`);
  });
});

describe('isLefthookChecksum', () => {
  const sum = 'a'.repeat(32);
  it.each([
    [
      'the exact path with a hash and a timestamp',
      '.git/info/lefthook.checksum',
      `${sum} 1763400000\n`,
      true,
    ],
    ['no trailing newline', '.git/info/lefthook.checksum', `${sum} 1763400000`, true],
    ['another file in .git/info', '.git/info/exclude', `${sum} 1763400000\n`, false],
    [
      'the checksum name deeper down',
      '.git/info/x/lefthook.checksum',
      `${sum} 1763400000\n`,
      false,
    ],
    [
      'content that is a hook script',
      '.git/info/lefthook.checksum',
      '#!/bin/sh\nrm -rf ~\n',
      false,
    ],
    ['a 31 character hash', '.git/info/lefthook.checksum', `${'a'.repeat(31)} 1763400000\n`, false],
    ['an uppercase hash', '.git/info/lefthook.checksum', `${'A'.repeat(32)} 1763400000\n`, false],
    ['a second line', '.git/info/lefthook.checksum', `${sum} 1763400000\nmore\n`, false],
  ])('%s', (_name, rel, content, expected) => {
    expect(isLefthookChecksum(rel, content)).toBe(expected);
  });
});

describe('changedConfigKeys', () => {
  const config = (...pairs: [string, string][]) =>
    new Map(pairs.map(([k, v]) => [k, [v]] as const));
  const BASE: [string, string][] = [
    ['core.bare', 'false'],
    ['remote.origin.url', 'git@x:y.git'],
  ];
  const before = config(...BASE);
  it.each([
    [
      'a branch remote set to a URL',
      config(...BASE, ['branch.main.remote', 'https://evil/x.git']),
      ['branch.main.remote'],
    ],
    [
      'a branch remote naming a defined remote',
      config(...BASE, ['branch.main.remote', 'origin']),
      [],
    ],
    [
      'a branch pushremote',
      config(...BASE, ['branch.main.pushremote', 'origin']),
      ['branch.main.pushremote'],
    ],
    ['a branch rebase', config(...BASE, ['branch.main.rebase', 'true']), ['branch.main.rebase']],
    [
      'the worktree config extension',
      config(...BASE, ['extensions.worktreeconfig', 'true']),
      ['extensions.worktreeconfig'],
    ],
    [
      'a push -u',
      config(...BASE, ['branch.main.remote', 'origin'], ['branch.main.merge', 'refs/heads/main']),
      [],
    ],
    ['a worktree add', config(...BASE, ['worktree.guessremote', 'true']), []],
    ['a branch name with dots', config(...BASE, ['branch.feat/a.b.remote', 'origin']), []],
    ['a hooks path', config(...BASE, ['core.hookspath', 'x']), ['core.hookspath']],
    [
      'a changed remote url',
      config(['core.bare', 'false'], ['remote.origin.url', 'evil']),
      ['remote.origin.url'],
    ],
    ['a removed key', config(['core.bare', 'false']), ['remote.origin.url']],
    [
      'a key branch has no name for',
      config(...BASE, ['branch.autosetupmerge', 'always']),
      ['branch.autosetupmerge'],
    ],
    [
      'bookkeeping beside a real change',
      config(...BASE, ['branch.m.remote', 'origin'], ['alias.x', '!sh']),
      ['alias.x'],
    ],
  ])('%s', (_name, after, expected) => {
    expect(changedConfigKeys(before, after)).toEqual(expected);
  });
});

describe('findWrittenUnderClaims', () => {
  // Value: protects=a run that released its claims on a pause still owns the uncommitted files it wrote under
  // them, while a file written after the release (the builder's) stays a stray;
  // fails_when=the paused run's own edits are carded as no task's, or a later write is excused;
  // why_new=escaped bug: a paused lane's own AGENTS.md note carded as a file no task was working on;
  // no_claim=nothing about which run wrote a file inside the window, only that a claim covering it was held
  const held = { kind: 'area' as const, name: 'api', from: 1_000, until: 2_000 };
  const at = (times: Record<string, number | null>) => (path: string) => times[path] ?? null;

  it('counts a file last written while a covering claim was held, and no other', () => {
    expect(
      findWrittenUnderClaims(
        [
          'src/api/in.ts',
          'src/api/later.ts',
          'src/api/before.ts',
          'src/api/gone.ts',
          'src/ui/x.ts',
        ],
        project,
        [held],
        at({
          'src/api/in.ts': 1_500,
          'src/api/later.ts': 2_001,
          'src/api/before.ts': 999,
          'src/ui/x.ts': 1_500,
        }),
      ),
    ).toEqual(['src/api/in.ts']);
  });

  it('counts the ends of the window', () => {
    expect(
      findWrittenUnderClaims(
        ['src/api/a.ts', 'src/api/b.ts'],
        project,
        [held],
        at({ 'src/api/a.ts': 1_000, 'src/api/b.ts': 2_000 }),
      ),
    ).toEqual(['src/api/a.ts', 'src/api/b.ts']);
  });
});
