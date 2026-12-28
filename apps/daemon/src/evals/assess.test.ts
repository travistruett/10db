import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EvalAssessmentState, EvalManifestSource, type EvalManifest } from '@10db/contracts';
import { createTestStore, seedProject } from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTempRepo, isolatedGitEnv, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { createGit } from '../git';
import { silentLogger } from '../log';
import { createEvalsAssessor } from './assess';
import { readEvalManifest } from './manifest-store';
import { createEvalsService } from './service';

let repo: TempDir | null = null;
let closeStore: (() => void) | null = null;
afterEach(() => {
  closeStore?.();
  repo?.cleanup();
});

const manifest = (label: string): EvalManifest => ({
  suites: [
    { key: 'chat.answer', label, definitionPaths: ['evals/chat/answer.py'], coveredPaths: [] },
  ],
  gaps: [],
  callPatterns: [],
});

describe('evals assessor', () => {
  it("leaves an agent's manifest recorded during a scheduled ask, and Assess now replaces it", async () => {
    repo = createTempRepo();
    mkdirSync(join(repo.path, 'evals/chat'), { recursive: true });
    writeFileSync(join(repo.path, 'evals/chat/answer.py'), '# eval\n');
    const env = isolatedGitEnv();
    execFileSync('git', ['-C', repo.path, 'add', 'evals/chat/answer.py'], { env, stdio: 'pipe' });
    execFileSync('git', ['-C', repo.path, 'commit', '-q', '-m', 'evals'], { env, stdio: 'pipe' });

    const { store, close } = createTestStore();
    closeStore = close;
    const project = seedProject(store, { name: 'p', repoPath: repo.path });
    const state = createStateStore(store, createEventBus());
    const git = createGit({ worktreeRoot: join(repo.path, '..', 'unused') });
    const evals = createEvalsService({ state, git, logger: silentLogger });
    const repoPath = repo.path;
    let asks = 0;
    const assessor = createEvalsAssessor({
      state,
      git,
      evals,
      logger: silentLogger,
      scheduleMs: 0,
      // The model: on the first question an agent records its manifest before the model answers.
      asker: async () => {
        asks += 1;
        if (asks === 1) await evals.record(project.id, repoPath, manifest('agent'));
        return JSON.stringify(manifest('auto'));
      },
    });

    assessor.schedule(project.id);
    await vi.waitFor(
      () => {
        expect(assessor.status(project.id).state).not.toBe(EvalAssessmentState.Assessing);
        expect(asks).toBe(1);
      },
      { timeout: 10_000 },
    );
    expect(assessor.status(project.id).state).toBe(EvalAssessmentState.Failed);
    expect(assessor.status(project.id).reason).toMatch(/nothing changed/u);
    const kept = readEvalManifest(store.db, project.id);
    expect(kept?.source).toBe(EvalManifestSource.Agent);
    expect(kept?.manifest.suites[0]?.label).toBe('agent');

    expect(await assessor.assess(project.id)).toEqual({ ok: true });
    const replaced = readEvalManifest(store.db, project.id);
    expect(replaced?.source).toBe(EvalManifestSource.Auto);
    expect(replaced?.manifest.suites[0]?.label).toBe('auto');
    assessor.stop();
  });

  it('assesses again a commit made while it was asking', async () => {
    repo = createTempRepo();
    const env = isolatedGitEnv();
    const repoPath = repo.path;
    mkdirSync(join(repoPath, 'evals/chat'), { recursive: true });
    const commit = (text: string): string => {
      writeFileSync(join(repoPath, 'evals/chat/answer.py'), text);
      for (const args of [
        ['add', 'evals/chat/answer.py'],
        ['commit', '-q', '-m', 'evals'],
      ])
        execFileSync('git', ['-C', repoPath, ...args], { env, stdio: 'pipe' });
      return execFileSync('git', ['-C', repoPath, 'rev-parse', 'HEAD'], { env }).toString().trim();
    };
    commit('# eval\n');

    const { store, close } = createTestStore();
    closeStore = close;
    const project = seedProject(store, { name: 'p', repoPath });
    const state = createStateStore(store, createEventBus());
    const git = createGit({ worktreeRoot: join(repoPath, '..', 'unused') });
    const evals = createEvalsService({ state, git, logger: silentLogger });
    let asks = 0;
    let later = '';
    const assessor = createEvalsAssessor({
      state,
      git,
      evals,
      logger: silentLogger,
      scheduleMs: 0,
      // A commit lands, and schedules a look, while the first question is being answered.
      asker: async () => {
        asks += 1;
        if (asks === 1) {
          later = commit('# eval, changed\n');
          assessor.schedule(project.id);
        }
        await Promise.resolve();
        return JSON.stringify(manifest('auto'));
      },
    });

    assessor.schedule(project.id);
    await vi.waitFor(
      () => {
        expect(readEvalManifest(store.db, project.id)?.commit).toBe(later);
        expect(asks).toBe(2);
      },
      { timeout: 10_000 },
    );
  });

  it('assesses a project whose eval files hold more than it may read, from the ones that fit', async () => {
    repo = createTempRepo();
    mkdirSync(join(repo.path, 'evals/chat'), { recursive: true });
    const names = Array.from({ length: 10 }, (_, i) => `evals/chat/case_${String(i)}.py`);
    for (const name of names) writeFileSync(join(repo.path, name), '# case\n'.repeat(6000));
    const env = isolatedGitEnv();
    execFileSync('git', ['-C', repo.path, 'add', ...names], { env, stdio: 'pipe' });
    execFileSync('git', ['-C', repo.path, 'commit', '-q', '-m', 'evals'], { env, stdio: 'pipe' });

    const { store, close } = createTestStore();
    closeStore = close;
    const project = seedProject(store, { name: 'p', repoPath: repo.path });
    const state = createStateStore(store, createEventBus());
    const git = createGit({ worktreeRoot: join(repo.path, '..', 'unused') });
    const asked: string[] = [];
    const assessor = createEvalsAssessor({
      state,
      git,
      evals: createEvalsService({ state, git, logger: silentLogger }),
      logger: silentLogger,
      asker: (prompt) => {
        asked.push(prompt);
        return Promise.resolve(
          JSON.stringify({
            suites: [{ key: 'chat', definitionPaths: ['evals/chat/case_0.py'] }],
            gaps: [],
          }),
        );
      },
    });
    expect(await assessor.assess(project.id)).toEqual({ ok: true });
    expect(asked.join('')).toContain('evals/chat/case_0.py');
    assessor.stop();
  });
});
