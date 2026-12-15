import { createTestStore, getProject, readHazardAssessment, seedProject } from '@10db/db';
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
    let surveys = 0;
    let head = 'a'.repeat(40);
    const clock = new ManualClock();
    const answers: ((answer: string) => void)[] = [];
    const assessor = createHazardAssessor({
      state,
      git: {
        operation: (fn) => fn(),
        survey: () => {
          surveys += 1;
          return Promise.resolve({ files: ['package.json'], commits: [] });
        },
        commitAt: () => Promise.resolve(head),
        fileAt: () => Promise.resolve({ kind: 'file', text: '{"scripts":{"db:migrate":"tool"}}' }),
      },
      asker: () => {
        asks += 1;
        return new Promise<string>((resolve) => {
          answers.push(resolve);
        });
      },
      logger: silentLogger,
      clock,
      scheduleMs: 0,
    });

    try {
      const manual = assessor.assess(project.id);
      await waitFor(() => asks === 1);
      head = 'b'.repeat(40);
      assessor.schedule(project.id);
      clock.advance(0);
      answers[0]?.('{"additions":[],"removals":[]}');

      await waitFor(() => asks === 2);
      expect(await manual).toMatchObject({ ok: false });
      assessor.schedule(project.id);
      clock.advance(0);
      const trailing = assessor.assess(project.id);
      answers[1]?.(
        '{"additions":[{"hazard":"deps","kind":"command","value":"npm run db:migrate","reason":"Updates dependencies.","file":"package.json","line":1}],"removals":[]}',
      );
      expect(await trailing).toEqual({ ok: true, added: 1, removals: 0 });
      await waitFor(() => surveys >= 3);

      expect(readHazardAssessment(created.store.db, project.id).commit).toBe(head);
      expect(
        getProject(created.store.db, project.id)
          .hazards.find((hazard) => hazard.name === 'deps')
          ?.commands.includes('npm run db:migrate'),
      ).toBe(true);
      expect(asks).toBe(2);
      assessor.schedule(project.id);
      clock.advance(0);
      assessor.stop();
    } finally {
      created.close();
    }
  });

  it('stops reading after the total text cap and keeps only complete final lines', async () => {
    const paths = Array.from({ length: 60 }, (_, index) => `docs/setup-${String(index)}.md`);
    const full = Array.from({ length: 400 }, () => 'x'.repeat(239)).join('\n');
    const almostFull = [...Array.from({ length: 49 }, () => 'x'.repeat(239)), 'x'.repeat(238)].join(
      '\n',
    );
    const reads: string[] = [];
    const found = await readRepoText(
      {
        operation: (fn) => fn(),
        survey: () => Promise.resolve({ files: paths, commits: [] }),
        commitAt: () => Promise.resolve('a'.repeat(40)),
        fileAt: (_repo, _commit, path) => {
          reads.push(path);
          return Promise.resolve({ kind: 'file', text: reads.length === 4 ? almostFull : full });
        },
      },
      '/repo',
    );

    expect(found).not.toBeNull();
    const chars = found?.files
      .flatMap((file) => file.lines)
      .reduce((sum, line) => sum + line.length + 1, 0);
    expect(chars).toBe(299_999);
    expect(reads).toHaveLength(5);
    expect(found?.skipped).toBe(56);
  });
});
