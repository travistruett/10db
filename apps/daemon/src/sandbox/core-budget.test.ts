import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRepoConfigFileIn } from '../sessions';
import { coreBudgetEnv, CoreBudgetVariable, coreShare, projectCeilings } from './core-budget';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'core-budget-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Every budget variable at `count`, with `over` on top. */
function every(count: number, over: Record<string, string> = {}): Record<string, string> {
  const names = Object.values(CoreBudgetVariable);
  return { ...Object.fromEntries(names.map((name) => [name, String(count)])), ...over };
}

/** A checkout holding `files`, by path under it. */
function checkout(name: string, files: Readonly<Record<string, string>>): string {
  const dir = join(root, name);
  mkdirSync(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

describe('the core budget', () => {
  it('shares the cores among busy lanes and gate slots, never below 1', () => {
    for (const [cores, lanes, slots, share] of [
      [10, 4, 1, 2],
      [12, 1, 1, 6],
      [4, 8, 1, 1],
      [10, 0, 0, 10],
    ] as const)
      expect.soft(coreShare(cores, lanes, slots), [cores, lanes, slots].join('/')).toBe(share);
  });

  it('keeps a lower number the session already has, and caps a higher or unusable one', () => {
    const env = coreBudgetEnv(
      4,
      {
        GOMAXPROCS: '1',
        CARGO_BUILD_JOBS: '32',
        RUST_TEST_THREADS: '0',
        VITEST_MAX_WORKERS: '50%',
      },
      {},
    );
    expect(env).toEqual(every(4, { GOMAXPROCS: '1' }));
  });

  it("keeps the lower number the project's own config or gate command sets", () => {
    const outside = join(root, 'outside.ts');
    writeFileSync(outside, 'export default { test: { maxWorkers: 1 } };');
    const linked = checkout('linked', {
      'node_modules/dep/package.json': '{"scripts":{"test":"vitest --maxWorkers=1"}}',
    });
    symlinkSync(outside, join(linked, 'vitest.config.ts'));
    const cases = [
      [
        'a serial suite',
        checkout('serial', { 'vitest.config.ts': 'test: { fileParallelism: false }' }),
        [],
        every(4, { VITEST_MAX_WORKERS: '1' }),
      ],
      [
        'the lowest of nested configs and scripts',
        checkout('nested', {
          'vite.config.mts': 'test: { maxWorkers: 3 }',
          'apps/api/package.json': '{"scripts":{"test":"vitest run --maxWorkers 2"}}',
          '.cargo/config.toml':
            '[build]\njobs = 3\n[env]\nRUST_TEST_THREADS = "1"\nRAYON_NUM_THREADS = "2"\n',
        }),
        [],
        every(4, {
          VITEST_MAX_WORKERS: '2',
          CARGO_BUILD_JOBS: '3',
          RUST_TEST_THREADS: '1',
          RAYON_NUM_THREADS: '2',
        }),
      ],
      [
        'the gate command',
        checkout('command', {}),
        ['pnpm exec vitest run --no-file-parallelism'],
        every(4, { VITEST_MAX_WORKERS: '1' }),
      ],
      [
        'a linter thread count in the gate command',
        checkout('linter', {}),
        ['pnpm exec vp lint --threads=1'],
        every(4, { RAYON_NUM_THREADS: '1' }),
      ],
      ['a symlinked config and a dependency', linked, [], every(4)],
    ] as const;
    for (const [what, dir, commands, env] of cases)
      expect
        .soft(coreBudgetEnv(4, {}, projectCeilings(dir, commands, readRepoConfigFileIn)), what)
        .toEqual(env);
  });
});
