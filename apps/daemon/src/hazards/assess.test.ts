import { createTestStore, seedProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { waitFor } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createHazardAssessor } from './assess';

describe('scheduled hazard assessment', () => {
  const created = createTestStore();
  const state = createStateStore(created.store, createEventBus());
  const project = seedProject(created.store, { repoPath: '/repo' });

  afterEach(() => {
    created.close();
  });

  it('runs one trailing assessment when a watched commit arrives during an answer', async () => {
    let asks = 0;
    const clock = new ManualClock();
    let finishFirst: ((answer: string) => void) | undefined;
    const assessor = createHazardAssessor({
      state,
      git: {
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

    assessor.schedule(project.id);
    clock.advance(0);
    await waitFor(() => asks === 1);
    assessor.schedule(project.id);
    clock.advance(0);
    await waitFor(() => finishFirst !== undefined);
    finishFirst?.('not an assessment');

    await waitFor(() => asks === 2);
    assessor.stop();
    expect(asks).toBe(2);
  });
});
