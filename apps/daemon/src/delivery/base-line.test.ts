import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BaseVerdict, EvidenceKind, VerdictSource } from '@10db/contracts';
import { createTestStore, insertEvidence, recordBaseGateVerdict, type Store } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, seedWorkstream, type TempDir } from '../../test/fixtures';
import { createGit } from '../git';
import { readBaseLine } from './base-line';
import { classifyGateFailure, GateFailureClass } from './gate-failure-class';

const GATE = 'make gate';
const KEY = 'test:src/a.test.ts\0one';

let repo: TempDir;
let store: Store;
let closeStore: () => void;
beforeEach(() => {
  repo = createTempRepo();
  ({ store, close: closeStore } = createTestStore());
});
afterEach(() => {
  repo.cleanup();
  closeStore();
});

const rawGit = (...args: string[]) =>
  execFileSync('git', ['-C', repo.path, ...args], {
    env: isolatedGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();

function commit(name: string): string {
  writeFileSync(join(repo.path, `${name}.txt`), name);
  rawGit('add', `${name}.txt`);
  rawGit('commit', '-q', '-m', name);
  return rawGit('rev-parse', 'HEAD');
}

describe('readBaseLine', () => {
  it('reads the records a tip holds, with what a red one may have brought and who holds whom', async () => {
    const c1 = commit('c1');
    rawGit('checkout', '-q', '-b', 'side');
    const side = commit('side');
    rawGit('checkout', '-q', 'main');
    const c2 = commit('c2');
    const c3 = commit('c3');
    const c4 = commit('c4');

    const { project, workstream } = seedWorkstream(store, { gateCommand: GATE });
    const evidenceId = store.write((ctx) =>
      insertEvidence(ctx, {
        workstreamId: workstream.id,
        kind: EvidenceKind.Gate,
        command: GATE,
        exitCode: 1,
        summary: 'red',
        logPath: null,
        commitShas: [],
      }),
    ).value.id;
    const record = (commitSha: string, verdict: BaseVerdict, keys: string[]) =>
      store.write((ctx) =>
        recordBaseGateVerdict(ctx, {
          projectId: project.id,
          gateCommand: GATE,
          commit: commitSha,
          committedAt: new Date(rawGit('log', '-1', '--format=%cI', commitSha)).toISOString(),
          verdict,
          keys,
          source: VerdictSource.Gate,
          evidenceId,
        }),
      );
    record(c1, BaseVerdict.Green, []);
    record(c3, BaseVerdict.Red, [KEY]);
    // A record at a commit the tip does not hold is not on its line.
    record(side, BaseVerdict.Red, [KEY]);

    const line = await readBaseLine({
      git: createGit(),
      db: store.db,
      repo: repo.path,
      projectId: project.id,
      gateCommand: GATE,
      tip: c4,
      keys: [KEY],
    });

    expect(line.records.map((r) => [r.commit, r.verdict])).toEqual([
      [c3, BaseVerdict.Red],
      [c1, BaseVerdict.Green],
    ]);
    const red = line.records[0];
    if (!red) throw new Error('no red record');
    expect(line.mayHaveBrought(red)).toEqual(new Set([c2, c3]));
    expect(line.holds(c3, c3)).toBe(true);
    expect(line.holds(c4, c3)).toBe(false);
    expect(line.holds(c1, c3)).toBe(false);

    const classify = (own: string[]) =>
      classifyGateFailure({
        keys: [KEY],
        ...line,
        ownCommits: new Set(own),
        changedFiles: [],
      }).kind;
    expect(classify([c4])).toBe(GateFailureClass.Hold);
    expect(classify([c2])).toBe(GateFailureClass.FixLoop);
  });
});
