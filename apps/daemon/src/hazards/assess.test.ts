import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyHazardAdditions,
  createTestStore,
  findOpenByFoldKey,
  getProject,
  readHazardAssessment,
  seedProject,
} from '@10db/db';
import { describe, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, waitFor } from '../../test/fixtures';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { createGit } from '../git';
import { silentLogger } from '../log';
import { createHazardAssessor } from './assess';
import { readRepoText } from './repo-text';

describe('scheduled hazard assessment', () => {
  it('runs one current trailing assessment, persists it, and skips its unchanged coalesced retry', async () => {
    const repo = createTempRepo();
    const created = createTestStore();
    const state = createStateStore(created.store, createEventBus());
    const project = seedProject(created.store, { repoPath: repo.path });
    let asks = 0;
    const clock = new ManualClock();
    const answers: ((answer: string) => void)[] = [];
    const packagePath = join(repo.path, 'package.json');
    const commit = (body: string, message: string): string => {
      writeFileSync(packagePath, body);
      execFileSync('git', ['-C', repo.path, 'add', 'package.json'], { env: isolatedGitEnv() });
      execFileSync('git', ['-C', repo.path, 'commit', '-q', '-m', message], {
        env: isolatedGitEnv(),
      });
      return execFileSync('git', ['-C', repo.path, 'rev-parse', 'HEAD'], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    };
    commit('{"scripts":{"db:migrate":"tool"}}\n', 'add package');
    const assessor = createHazardAssessor({
      state,
      git: createGit(),
      asker: () => {
        asks += 1;
        if (asks > 2) return Promise.resolve('unexpected repeated question');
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
      const head = commit('{"scripts":{"db:migrate":"tool"},"private":true}\n', 'revise package');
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
      // Join the unchanged read that started when the answer landed, through its final Git read.
      expect(await assessor.assess(project.id)).toEqual({ ok: true, added: 0, removals: 0 });

      expect(readHazardAssessment(created.store.db, project.id).commit).toBe(head);
      expect(
        getProject(created.store.db, project.id)
          .hazards.find((hazard) => hazard.name === 'deps')
          ?.commands.includes('npm run db:migrate'),
      ).toBe(true);
      expect(asks).toBe(2);
    } finally {
      assessor.stop();
      created.close();
      repo.cleanup();
    }
  });

  it('proposes a command for removal only when the whole of its evidence file stopped naming it', async () => {
    const repo = createTempRepo();
    const created = createTestStore();
    const state = createStateStore(created.store, createEventBus());
    const project = seedProject(created.store, { repoPath: repo.path });
    const commit = (files: Record<string, readonly string[]>): void => {
      for (const [path, lines] of Object.entries(files))
        writeFileSync(join(repo.path, path), `${lines.join('\n')}\n`);
      execFileSync('git', ['-C', repo.path, 'add', ...Object.keys(files)], {
        env: isolatedGitEnv(),
      });
      execFileSync('git', ['-C', repo.path, 'commit', '-q', '-m', 'change files'], {
        env: isolatedGitEnv(),
      });
    };
    const addition = (file: string, value: string) => ({
      hazard: 'deps',
      kind: 'command' as const,
      value,
      reason: 'Updates the lockfile.',
      evidence: { file, line: 1 },
    });
    // Named past the last line the model is given, and past the cut of a long line.
    commit({
      'AGENTS.md': [...Array.from({ length: 450 }, () => 'notes'), 'Run `make sync_defaults`.'],
      'CONTRIBUTING.md': [`${'x'.repeat(300)} make seed_data`],
      'README.md': ['The old target is gone.'],
    });
    state.write((ctx) =>
      applyHazardAdditions(ctx, project.id, [
        addition('AGENTS.md', 'make sync_defaults'),
        addition('CONTRIBUTING.md', 'make seed_data'),
        addition('README.md', 'make old_lock'),
      ]),
    );
    const assessor = createHazardAssessor({
      state,
      git: createGit(),
      asker: () => Promise.resolve('{"additions":[],"removals":[]}'),
      logger: silentLogger,
      clock: new ManualClock(),
    });

    try {
      expect(await assessor.assess(project.id)).toEqual({ ok: true, added: 0, removals: 1 });

      const card = findOpenByFoldKey(created.store.db, project.id, `hazard-removals:${project.id}`);
      expect(JSON.stringify(card)).toContain('make old_lock');
      expect(JSON.stringify(card)).not.toContain('sync_defaults');
      expect(JSON.stringify(card)).not.toContain('seed_data');
    } finally {
      assessor.stop();
      created.close();
      repo.cleanup();
    }
  });

  it('keeps complete lines at the text limit and counts every remaining file', async () => {
    const repo = createTempRepo();
    try {
      const docs = join(repo.path, 'docs');
      mkdirSync(docs);
      const text = Array.from({ length: 201 }, () => 'x'.repeat(238)).join('\n');
      const paths = Array.from({ length: 60 }, (_, index) => `docs/setup-${String(index)}.md`);
      for (const path of paths) writeFileSync(join(repo.path, path), text);
      execFileSync('git', ['-C', repo.path, 'add', ...paths], { env: isolatedGitEnv() });
      execFileSync('git', ['-C', repo.path, 'commit', '-q', '-m', 'add setup docs'], {
        env: isolatedGitEnv(),
      });

      const found = await readRepoText(createGit(), repo.path);

      expect(found).not.toBeNull();
      const chars = found?.files
        .flatMap((file) => file.lines)
        .reduce((sum, line) => sum + line.length + 1, 0);
      expect(chars).toBe(299_945);
      expect(found?.files.at(-1)?.lines.at(-1)).toBe('x'.repeat(238));
      expect(found?.skipped).toBe(54);
    } finally {
      repo.cleanup();
    }
  });
});
