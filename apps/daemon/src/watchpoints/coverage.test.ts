import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NO_TAGS,
  KnowledgeScope,
  KnowledgeState,
  mintId,
  PrincipleKind,
  PrincipleStatus,
  type PrincipleDto,
  type Watchpoint,
} from '@10db/contracts';
import { createTempRepo, isolatedGitEnv, waitFor } from '../../test/fixtures';
import { createGit } from '../git';
import { UNKNOWN_WORK } from '../knowledge';
import { silentLogger } from '../log';
import { coverageOf, coverageSignature, createWatchpointCoverage } from './coverage';
import { watchpointPrinciples } from './knowledge';
import { verdictKey, type LineVerdict } from './line-verdicts';

const tracked = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'docs/readme.md', '.github/ci.yml'];

describe('coverageOf', () => {
  it('counts globs alone, and with lines the files a line matched in, never counting low', () => {
    const globbed = { globs: ['src/**'], lines: [] };
    expect(coverageOf(globbed, tracked, new Map())).toEqual({
      files: 3,
      examples: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
      incomplete: false,
    });
    expect(coverageOf({ ...globbed, globs: ['**'] }, tracked, new Map()).files).toBe(5);

    const lined = { globs: ['src/**'], lines: ['claude-'] };
    const at = (path: string) => verdictKey(coverageSignature(lined), path);
    const verdicts = new Map<string, LineVerdict>([
      [at('src/a.ts'), { matched: true, cut: false }],
      [at('src/b.ts'), { matched: false, cut: false }],
      // A matched line proves coverage even when a long line was cut.
      [at('src/c.ts'), { matched: true, cut: true }],
    ]);
    expect(coverageOf(lined, tracked, verdicts)).toEqual({
      files: 2,
      examples: ['src/a.ts', 'src/c.ts'],
      incomplete: false,
    });
    // A cut line with no match might hold one past the cut: the count can't be trusted.
    verdicts.set(at('src/b.ts'), { matched: false, cut: true });
    expect(coverageOf(lined, tracked, verdicts).incomplete).toBe(true);
    // No verdict: too large or binary to read, so it does not count.
    expect(coverageOf(lined, tracked, new Map())).toEqual({
      files: 0,
      examples: [],
      incomplete: false,
    });
    // Another watchpoint with the same lines under the same key never reads this one's verdicts.
    const edited = { globs: ['src/**'], lines: ['gpt-'] };
    expect(coverageOf(edited, tracked, verdicts).files).toBe(0);
  });
});

describe('a line count that failed', () => {
  it('is counted again a minute later, not before', async () => {
    const repo = createTempRepo();
    try {
      writeFileSync(join(repo.path, 'a.ts'), 'claude-\n');
      for (const args of [
        ['add', 'a.ts'],
        ['commit', '-q', '-m', 'a'],
      ])
        execFileSync('git', ['-C', repo.path, ...args], { env: isolatedGitEnv(), stdio: 'pipe' });
      const git = createGit();
      let reads = 0;
      let landed = 0;
      let clock = 0;
      const coverage = createWatchpointCoverage({
        git: {
          survey: (...args) => git.survey(...args),
          commitAt: (...args) => git.commitAt(...args),
          // The first read passes its deadline, as one on a loaded Mac does.
          surveyTexts: (...args) => {
            reads += 1;
            return reads === 1 ? Promise.reject(new Error('timed out')) : git.surveyTexts(...args);
          },
        },
        subjects: () => null,
        landed: () => {
          landed += 1;
        },
        logger: silentLogger,
        now: () => clock,
      });
      const project = { id: mintId('Project'), repoPath: repo.path };
      const watchpoint = { key: 'models', globs: ['**'], lines: ['claude-'], question: null };
      const read = async () =>
        (await coverage.read(project, [watchpoint as unknown as Watchpoint]))[0];

      expect((await read())?.state).toBe('counting');
      await waitFor(() => landed === 1);
      clock = 59_000;
      expect((await read())?.state).toBe('unreadable');
      expect(reads).toBe(1);

      clock = 60_000;
      await read();
      await waitFor(() => landed === 2);
      expect(await read()).toMatchObject({ state: 'counted', files: 1 });
    } finally {
      repo.cleanup();
    }
  });
});

const now = '2026-11-27T00:00:00.000Z';
const principle = (
  topicKey: string,
  statement: string,
  over: Partial<PrincipleDto> = {},
): PrincipleDto => ({
  id: mintId('Principle'),
  projectId: null,
  scope: KnowledgeScope.You,
  area: null,
  tags: NO_TAGS,
  statement,
  rationale: null,
  kind: PrincipleKind.Policy,
  topicKey,
  status: PrincipleStatus.Confirmed,
  state: KnowledgeState.Current,
  supersedesId: null,
  supersededById: null,
  sourceId: mintId('Source'),
  sourceQuote: null,
  speaker: null,
  confirmedBy: null,
  confirmedAt: now,
  retiredAt: null,
  retiredBy: null,
  retiredReason: null,
  withdrawnAt: null,
  withdrawnBy: null,
  withdrawnReason: null,
  createdAt: now,
  updatedAt: now,
  ...over,
});

describe('watchpointPrinciples', () => {
  const ui: Pick<Watchpoint, 'key' | 'knowledge'> = { key: 'design', knowledge: ['ui'] };

  it('joins a key or its children, the most specific scope, at most five, and no belief', () => {
    const exact = principle('ui', 'Use the shared button.');
    const child = principle('ui.spacing', 'Space in eights.');
    const near = principle('uix', 'Not under ui.');
    const belief = principle('ui.mood', 'A hunch.', { kind: PrincipleKind.Belief });
    const yours = principle('ui.density', 'Compact tables.');
    const projects = principle('ui.density', 'Roomy tables here.', {
      scope: KnowledgeScope.Project,
    });
    const area = principle('ui.api', 'Only for the api area.', {
      scope: KnowledgeScope.Area,
      area: 'api',
    });
    const joined = watchpointPrinciples(
      [ui, { key: 'plain', knowledge: [] }],
      [exact, child, near, belief, yours, projects, area],
      { ...UNKNOWN_WORK, areas: ['web'] },
    );
    expect(joined.get('design')?.map((p) => p.statement)).toEqual([
      'Use the shared button.',
      'Space in eights.',
      'Roomy tables here.',
    ]);
    expect(joined.has('plain')).toBe(false);

    const many = Array.from({ length: 8 }, (_, i) =>
      principle(`ui.k${String(i)}`, `Rule ${String(i)}`),
    );
    expect(watchpointPrinciples([ui], many, UNKNOWN_WORK).get('design')).toHaveLength(5);
  });
});
