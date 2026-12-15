import { createTestStore, seedProject } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { waitFor } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createHazardAssessor } from './assess';
import { readRepoText } from './repo-text';

describe('scheduled hazard assessment', () => {
  it('runs one trailing assessment when a watched commit arrives during an answer', async () => {
    const created = createTestStore();
    const state = createStateStore(created.store, createEventBus());
    const project = seedProject(created.store, { repoPath: '/repo' });
    let asks = 0;
    const clock = new ManualClock();
    let finishFirst: ((answer: string) => void) | undefined;
    const assessor = createHazardAssessor({
      state,
      git: {
        operation: (fn) => fn(),
        survey: () => Promise.resolve({ files: ['package.json'], commits: [] }),
        commitAt: () => Promise.resolve(asks === 0 ? 'a'.repeat(40) : 'b'.repeat(40)),
        fileAt: () => Promise.resolve({ kind: 'file', text: '{"scripts":{}}' }),
      },
      asker: () => {
        asks += 1;
        if (asks > 1) return Promise.resolve('not an assessment');
        return new Promise<string>((resolve) => {
          finishFirst = resolve;
        });
      },
      logger: silentLogger,
      clock,
      scheduleMs: 0,
    });

    try {
      const manual = assessor.assess(project.id);
      await waitFor(() => asks === 1);
      assessor.schedule(project.id);
      clock.advance(0);
      await waitFor(() => finishFirst !== undefined);
      finishFirst?.('not an assessment');

      await waitFor(() => asks === 2);
      await manual;
      assessor.schedule(project.id);
      clock.advance(0);
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
      assessor.stop();
      expect(asks).toBe(2);
    } finally {
      created.close();
    }
  });

  it('stops reading after the total text cap and keeps only complete final lines', async () => {
    const paths = Array.from({ length: 60 }, (_, index) => `docs/setup-${String(index)}.md`);
    const text = Array.from({ length: 400 }, () => 'x'.repeat(239)).join('\n');
    const reads: string[] = [];
    const found = await readRepoText(
      {
        operation: (fn) => fn(),
        survey: () => Promise.resolve({ files: paths, commits: [] }),
        commitAt: () => Promise.resolve('a'.repeat(40)),
        fileAt: (_repo, _commit, path) => {
          reads.push(path);
          return Promise.resolve({ kind: 'file', text });
        },
      },
      '/repo',
    );

    expect(found).not.toBeNull();
    const chars = found?.files
      .flatMap((file) => file.lines)
      .reduce((sum, line) => sum + line.length + 1, 0);
    expect(chars).toBeLessThanOrEqual(300_000);
    expect(reads).toHaveLength(4);
    expect(found?.skipped).toBe(56);
  });
});
