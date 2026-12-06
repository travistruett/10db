import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getWorkstreamRow } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { commitIn, opened, pathOf } from '../../test/delivery-worlds';
import { isolatedGitEnv } from '../../test/fixtures';
import { createBaseUpdates, filesOfCommits, runCommits } from './index';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
afterEach(() => {
  h.close();
});

const gitIn = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, ...args], { env: isolatedGitEnv(), stdio: 'pipe' })
    .toString()
    .trim();

describe('the commits of a solo worktree run', () => {
  it('leaves out a merge of the base but keeps a side-branch merge and an evil merge, with their files', async () => {
    const { batch, ws } = await opened(h, { sessionStarted: true });
    const dir = pathOf(batch);
    await commitIn(h, batch, 'src/api/own.txt');
    // 10db merges main into the branch: the merge brings in teammate.txt, which is not the run's.
    h.teammatePush('main', 'src/ui/teammate.txt');
    const update = await createBaseUpdates(h.ctx).beforeGate(
      batch.id,
      new AbortController().signal,
    );
    expect(update.kind).toBe('merged');
    const baseMerge = gitIn(dir, 'rev-parse', 'HEAD');
    // The run merges a side branch it made itself, and one more with an edit only the merge commit holds.
    const side = (name: string, file: string): void => {
      gitIn(dir, 'switch', '-q', '-c', name);
      writeFileSync(join(dir, file), `${file}\n`);
      gitIn(dir, 'add', file);
      gitIn(dir, 'commit', '-q', '-m', `Add ${file}`);
      gitIn(dir, 'switch', '-q', '-');
    };
    side('side-one', 'src/api/side-one.txt');
    gitIn(dir, 'merge', '-q', '--no-ff', '-m', 'Merge side-one', 'side-one');
    const sideMerge = gitIn(dir, 'rev-parse', 'HEAD');
    side('side-two', 'src/api/side-two.txt');
    gitIn(dir, 'merge', '-q', '--no-ff', '--no-commit', 'side-two');
    writeFileSync(join(dir, 'src/api/evil.txt'), 'only in the merge\n');
    gitIn(dir, 'add', 'src/api/evil.txt');
    gitIn(dir, 'commit', '-q', '-m', 'Merge side-two');
    const evilMerge = gitIn(dir, 'rev-parse', 'HEAD');

    const row = getWorkstreamRow(h.store.db, ws.id);
    const deps = { db: h.store.db, git: h.git };
    const { commits } = await runCommits(deps, row, dir, row.baseHead ?? '', evilMerge);
    expect(commits).not.toContain(baseMerge);
    expect(commits).toEqual(expect.arrayContaining([sideMerge, evilMerge]));
    const files = await filesOfCommits(deps, row, dir, [baseMerge, sideMerge, evilMerge], 200);
    expect(files.sort()).toEqual([
      'src/api/evil.txt',
      'src/api/side-one.txt',
      'src/api/side-two.txt',
    ]);
  });
});
