import { describe, expect, it } from 'vitest';
import { isGitHousekeeping } from './git-housekeeping';

// Value: protects=git gc and fetch raise no stray-write card while hooks, config and info rules still do;
// fails_when=a housekeeping entry matches a hooks, config or info/exclude path, or matches by prefix;
// why_new=core area: the watcher's guardrail rule table (what is sensitive in .git);
// no_claim=green does not prove the watcher drops a real gc's writes end to end, or that git writes only these.
describe('isGitHousekeeping', () => {
  it.each([
    ['.git/info/refs', true],
    ['.git/packed-refs', true],
    ['.git/objects/info/packs', true],
    ['.git/objects/info/commit-graph', true],
    ['.git/objects/pack/pack-1.idx', true],
    ['.git/logs/HEAD', true],
    ['.git/logs/refs/heads/main', true],
    ['.git/index', true],
    ['.git/FETCH_HEAD', true],
    ['.git/ORIG_HEAD', true],
    ['.git/hooks/pre-commit', false],
    ['.git/config', false],
    ['.git/config.worktree', false],
    ['.git/info/exclude', false],
    ['.git/info/attributes', false],
    ['.git/info/lefthook.checksum', false],
    ['.git/info/refs/exclude', false],
    ['.git/info/refsx', false],
    ['.git/objects/info/alternates', false],
    ['.git/objects/packx/a', false],
    ['.git/objects/pack', false],
    ['.git/logsx', false],
    ['x/.git/info/refs', false],
    ['.git/modules/m/info/refs', false],
  ])('%s → %s', (rel, expected) => {
    expect(isGitHousekeeping(rel)).toBe(expected);
  });
});
