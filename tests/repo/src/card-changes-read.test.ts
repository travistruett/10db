import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './workspace';

/** The git reads of what changed between two commits. */
const OWN_READ = /\.(?:diffSince|filesChangedBetween|changedFilesSince)\(/g;

/** The modules that raise cards from a change, and the runner and handoff that read a run's changes for them. */
const RAISERS = [
  'apps/daemon/src/**/*card*.ts',
  'apps/daemon/src/runner/runner.ts',
  'apps/daemon/src/mcp/tools.ts',
];

/** Raisers whose read is not of a run's own changes, each with why. */
const OTHER_READS: Record<string, string> = {
  'apps/daemon/src/delivery/copy-landing-cards.ts':
    'reads what a landing brought into the project, between two commits of its own, not what a run changed',
};

/** The raw reads in `source`, which a raiser makes through `runCommits`, `diffOfRanges` and `ownChangedPaths` instead. */
const ownReads = (source: string): string[] => [...source.matchAll(OWN_READ)].map((m) => m[0]);

describe('a card raiser reads a run’s changes through one module', () => {
  it('holds for every card raiser in the daemon', () => {
    const raw = globSync(RAISERS, { cwd: repoRoot })
      .filter((file) => !file.endsWith('.test.ts') && !(file in OTHER_READS))
      .filter((file) => ownReads(readFileSync(`${repoRoot}/${file}`, 'utf8')).length > 0);
    expect(
      raw,
      'card raisers that read changes themselves; use runCommits/diffOfRanges/filesOfRanges/ownChangedPaths (delivery/run-commits.ts), which leave out what a merge of the base brought in',
    ).toEqual([]);
  });
});
