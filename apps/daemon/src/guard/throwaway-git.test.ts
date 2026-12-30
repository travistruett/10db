import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JudgeKind } from '@10db/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { judgeToolUse, type GuardInput } from './judge';
import { passGitCall } from './pass-git';
import { throwawayGit } from './throwaway-git';

const root = realpathSync(mkdtempSync(join(tmpdir(), '10db-throwaway-')));
const tempDir = join(root, 'temp');
const checkout = join(root, 'checkout');
mkdirSync(tempDir);
mkdirSync(checkout);
symlinkSync(checkout, join(tempDir, 'link'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const ORIGIN = '"$TMPDIR/origin.git"';
const WORK = '"$TMPDIR/work"';
const ROUND_TRIP = [
  `git init -q --bare -b main ${ORIGIN}`,
  `git clone -q ${ORIGIN} ${WORK}`,
  `git -C ${WORK} config user.email t@example.com`,
  `git -C ${WORK} add .`,
  `git -C ${WORK} commit -qm 'first ../x'`,
  `git -C ${WORK} push -q origin HEAD:main`,
].join(' && ');

/** How many of the command's segments are git calls that stay in the temp folder. */
const allowed = (command: string): number => throwawayGit(command, tempDir).size;

describe('throwawayGit', () => {
  it('takes git calls whose folder the command names inside the temp folder', () => {
    const rows: [string, number][] = [
      [ROUND_TRIP, 6],
      [`git -C ${tempDir}/work commit -m x`, 1],
      [`git -C $TMPDIR/work commit -m x 2>&1`, 1],
      [`cd "\${TMPDIR}/work" && git init && git commit --allow-empty -m x`, 2],
      [`mkdir -p ${WORK}; cd ${WORK} && git init -q && git push ${ORIGIN} main`, 2],
      [`git -c user.name=t -C ${WORK} commit -m x`, 1],
      [`GIT_AUTHOR_NAME=t git -C ${WORK} commit -m x`, 1],
    ];
    for (const [command, count] of rows) {
      expect([command, allowed(command)]).toEqual([command, count]);
    }
  });

  it('takes nothing that may reach outside it', () => {
    const rows = [
      // No folder named, or one that may not be the one git runs in.
      'git commit -m x',
      'git init',
      `cd ${WORK}; git commit -m x`,
      `cd ${WORK} || git commit -m x`,
      `true || cd ${WORK} && git commit -m x`,
      `{ true; } || cd ${WORK} && git commit -m x`,
      `cd ${WORK} && cd .. && cd .. && git commit -m x`,
      `cd ${WORK} && eval 'cd /' && git commit -m x`,
      `(cd ${WORK}) && git commit -m x`,
      // A folder or an address outside.
      `git -C ${checkout} commit -m x`,
      `git -C "$TMPDIR/../checkout" commit -m x`,
      `git -C "$TMPDIR/link" commit -m x`,
      `git -C ${WORK} -C ${checkout} commit -m x`,
      'git -C "$HOME/x" commit -m x',
      `git init ${checkout}`,
      `git clone ${checkout} ${WORK}`,
      `git clone . ${WORK}`,
      `git -C ${WORK} push ${checkout} main`,
      `git -C ${WORK} remote add up file://${checkout}`,
      `git -C ${WORK} push https://github.com/a/b.git main`,
      `git -C ${WORK} push git@github.com:a/b.git main`,
      `git init --template=${checkout} ${WORK}`,
      `git init --separate-git-dir ${WORK} ${ORIGIN}`,
      // Another repository, program or setting by other means.
      `git --git-dir=${checkout}/.git -C ${WORK} commit -m x`,
      `GIT_DIR=${checkout}/.git git -C ${WORK} commit -m x`,
      `export GIT_WORK_TREE=${checkout} && git -C ${WORK} add .`,
      `TMPDIR=${checkout} git -C "$TMPDIR" commit -m x`,
      `export TMPDIR=${checkout}; git -C "$TMPDIR" commit -m x`,
      `git -c core.sshCommand=x -C ${WORK} push origin main`,
      `git -C ${WORK} config core.hooksPath /tmp`,
      `git -C ${WORK} config --global user.name t`,
      `git -C ${WORK} push --receive-pack=x origin main`,
      `git -C ${WORK} rebase -x 'echo' main`,
      `env git -C ${WORK} commit -m x`,
      `git -C ${WORK} commit -m "$(date)"`,
    ];
    for (const command of rows) {
      expect([command, allowed(command)]).toEqual([command, 0]);
    }
  });

  it('opens those calls to the guard and leaves writes to the checkout refused', () => {
    const input = (command: string): GuardInput => ({
      toolName: 'Bash',
      toolInput: { command },
      repoPath: checkout,
      tempDir,
      areas: [],
      hazards: [],
      claims: [],
      readOnly: false,
      protectedPaths: [],
      judge: JudgeKind.Native,
      coveredByAllowRule: false,
    });
    expect(judgeToolUse(input(ROUND_TRIP)).decision).toBe('allow');
    for (const command of [
      'git commit -m x',
      `${ROUND_TRIP} && git push origin HEAD`,
      `git -C ${checkout} commit -m x`,
    ]) {
      expect([command, judgeToolUse(input(command)).decision]).toEqual([command, 'deny']);
    }
    // In a pass a temp repository's commit is never offered to run in the checkout.
    expect(passGitCall(`git -C ${WORK} commit -m x`, 'main', tempDir)).toBeNull();
    expect(passGitCall('git commit -m x', 'main', tempDir)?.kind).toBe('run');
  });
});
