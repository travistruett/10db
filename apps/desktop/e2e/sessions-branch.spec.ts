import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { z } from 'zod';
import { test } from './routed-test';
import { daemonUrl } from './daemon-url';
import { E2E_DIR, WORKER_INDEX, workerDir } from './paths';
import { sessionRow } from './session-rows';
import { claudeIsInstalled } from './claude-is-installed';
import { auth, createProject } from './shape-project';
import { selectProject } from './select-project';
import { openProject, startSession } from './open-session';

// A session's work on its own branch, on the real daemon: the tests each add their own project and
// drive a scripted session from script-book.json that changes a file, so the first change asks where to work.
// Each test stands alone; none reads what another left.

/** Runs git in a repository, with git's own config kept out. */
function git(repo: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
  }).trim();
}

const OpenChats = z.array(
  z.looseObject({
    work: z.looseObject({ worktree: z.string().nullable() }).nullable(),
  }),
);

/** The worktree a session works in, read from the daemon's open chats; the only one the project has. */
async function worktreeOf(request: APIRequestContext, project: string): Promise<string> {
  const chats = OpenChats.parse(
    await (await request.get(`${daemonUrl}/chats?open=1`, { headers: auth, maxRetries: 2 })).json(),
  );
  const found = chats.flatMap((chat) =>
    chat.work?.worktree?.includes(`/${project}-`) ? [chat.work.worktree] : [],
  );
  expect(found).toHaveLength(1);
  return found[0] ?? '';
}

const NOTES = { 'notes.md': '# Notes\n' };

const workBar = (page: Page) => page.getByRole('group', { name: 'Where this work happens' });

test('a session on a new branch: the first change asks, the move cuts a worktree, the edit is not in the checkout, then Commit and Merge into main', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  await openProject(page, request, 'sessions-branch', NOTES);
  const repo = join(E2E_DIR, 'sessions-branch-repo');
  await startSession(page, 'Edit on a branch');

  // The session read, then went to change a file: the bar asks, and the row says it needs the builder.
  await expect(page.getByText('Reading the notes first.', { exact: true })).toBeVisible();
  await expect(workBar(page)).toBeVisible();
  await expect(page.getByText('Waiting for your choice', { exact: true })).toBeVisible();

  // On a New Branch: the same conversation carries on in a worktree, which is the root of its edits.
  await workBar(page).getByRole('button', { name: 'A New Branch' }).click();
  await expect(page.getByText('Wrote the notes.', { exact: true })).toBeVisible();
  await expect(workBar(page)).toHaveCount(0);
  const worktree = await worktreeOf(request, 'sessions-branch');
  expect(worktree).not.toBe(repo);
  expect(git(worktree, 'branch', '--show-current')).toBe('edit-on-a-branch');
  // The e2e daemon runs no sandbox, so the agent's own write is refused; the builder's stand-in lands in
  // the worktree and never in the checkout.
  expect(git(repo, 'status', '--porcelain')).toBe('');
  writeFileSync(join(worktree, 'notes.md'), '# Notes\n\nWritten on a branch.\n');
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(readFileSync(join(repo, 'notes.md'), 'utf8')).toBe('# Notes\n');
  await page.reload();
  // The strip under the composer names the branch, its tooltip the whole place, and its count how much changed.
  await expect(page.getByTitle(/on edit-on-a-branch · not committed/)).toHaveText(
    'edit-on-a-branch',
  );
  await expect(page.getByRole('button', { name: /^Changes: 1 file, 2 added/ })).toBeVisible();

  // Commit lists the file, unchecked as nothing of the session's tools touched it, and commits it.
  await page.getByRole('button', { name: 'Commit', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Commit' });
  await expect(modal.getByRole('textbox', { name: 'Message' })).toHaveValue('Edit on a branch');
  await modal.getByRole('checkbox', { name: 'notes.md' }).check();
  await modal.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect(modal).toBeHidden();
  expect(git(worktree, 'log', '-1', '--format=%s')).toBe('Edit on a branch');
  await expect(page.getByTitle(/1 commit not merged into main/)).toBeVisible();

  // Changes opens as a drawer and Esc closes it.
  await page.getByRole('button', { name: /^Changes/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Changes' });
  await expect(drawer.getByText('notes.md').first()).toBeVisible();
  // Every file is a fold, and the first starts open.
  await expect(drawer.getByRole('button', { name: /^[MADR] notes\.md/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  // Esc closes the drawer while focus is inside it.
  await drawer.focus();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  // Merge into main: main has the commit and the checkout has the file.
  await page.getByRole('button', { name: 'Merge into main' }).click();
  await expect.poll(() => git(repo, 'log', 'main', '--format=%s')).toContain('Edit on a branch');
  expect(readFileSync(join(repo, 'notes.md'), 'utf8')).toBe('# Notes\n\nWritten on a branch.\n');
  await expect(page.getByTitle(/on edit-on-a-branch · nothing ahead of main/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Merge into main/ })).toHaveCount(0);
});

test('the question survives a reload, 1 answers it, and the next session offers that answer, which Enter takes', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  await openProject(page, request, 'sessions-choosing', NOTES);
  await startSession(page, 'Choose after a reload');
  await expect(workBar(page)).toBeVisible();
  await page.reload();
  await expect(workBar(page)).toBeVisible();
  await expect(sessionRow(page, /Choose after a reload/)).toHaveAttribute(
    'data-state',
    'needs_you',
  );
  // A project that has never answered offers no default.
  await expect(workBar(page).getByText(/last time in this project/)).toHaveCount(0);
  // The daemon holds the question, not the page: its restart is the daemon test's, since the e2e daemon
  // is the runner's to start and stop.
  await page.keyboard.press('1');
  await expect(page.getByText('Wrote the later notes.', { exact: true })).toBeVisible();
  await expect(sessionRow(page, /Choose after a reload/)).not.toHaveAttribute(
    'data-state',
    'needs_you',
  );

  // The next session still starts reading, and its first change offers the last answer: Here, on Enter.
  // No other test sends this line: the fake counts a scripted line's sessions across the whole run, and
  // choosing uses both of a line's scripts.
  await startSession(page, 'Edit here');
  await expect(page.getByText('Reading the todo list first.', { exact: true })).toBeVisible();
  await expect(
    workBar(page).getByText(
      'You chose Your Checkout last time in this project. Press Enter to choose it again.',
    ),
  ).toBeVisible();
  await expect(workBar(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Wrote the todo list.', { exact: true })).toBeVisible();
  await expect(workBar(page)).toHaveCount(0);
  await expect(page.getByTitle(/ · on main/)).toBeVisible();

  // Make a Board Task says where the task will run and how it lands before anything is created.
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: /^Make a Board Task/ }).click();
  const newTask = page.getByRole('dialog', { name: 'New Task' });
  await expect(newTask.getByRole('status', { name: 'Where this work runs' })).toHaveText(
    'This task runs in Your Folder and lands as a commit on the branch you have out.',
  );
});

test('Archive on a dirty worktree lists what would be lost, deletes it on the builder’s word, and Reopen brings the session back', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  await openProject(page, request, 'sessions-archive', NOTES);
  await startSession(page, 'Edit then archive');
  await expect(workBar(page)).toBeVisible();
  await workBar(page).getByRole('button', { name: 'A New Branch' }).click();
  await expect(page.getByText('Wrote the dirty notes.', { exact: true })).toBeVisible();
  const worktree = await worktreeOf(request, 'sessions-archive');
  writeFileSync(join(worktree, 'scratch.txt'), 'not committed\n');
  await page.reload();
  await page.getByRole('button', { name: 'More session actions' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText('scratch.txt')).toBeVisible();
  await confirm.getByRole('button', { name: /Archive and Delete/ }).click();
  await expect(sessionRow(page, /Edit then archive/)).toHaveCount(0);
  expect(existsSync(worktree)).toBe(false);

  // Reopen puts the session back on its branch, in a worktree again.
  await page.keyboard.press('Meta+Shift+t');
  await expect(sessionRow(page, /Edit then archive/)).toBeVisible();
  await expect.poll(() => existsSync(worktree)).toBe(true);
  expect(existsSync(join(worktree, 'scratch.txt'))).toBe(false);
  await expect(page.getByTitle(/ · on edit-then-archive/)).toBeVisible();
});

test('a pull request that conflicts: Resolve Conflicts has the session merge main in, only its own lines count as changed, and the pull request merges', async ({
  page,
  request,
}) => {
  const name = 'sessions-conflict';
  const projectId = await createProject(
    request,
    name,
    undefined,
    NOTES,
    'pull_request',
    true,
    'git@github.com:acme/widgets.git',
  );
  const repo = join(E2E_DIR, `${name}-repo`);
  const bare = `${repo}-origin.git`;
  writeFileSync(join(workerDir(WORKER_INDEX), 'fake-gh.json'), JSON.stringify({ bare }));
  await claudeIsInstalled(page);
  await selectProject(page, projectId);
  await page.goto('/board');
  await expect(page.getByRole('button', { name: new RegExp(`^Project: ${name}`) })).toBeVisible();

  await startSession(page, 'Edit then conflict');
  await workBar(page).getByRole('button', { name: 'A New Branch' }).click();
  await expect(page.getByText('Wrote the session notes.', { exact: true })).toBeVisible();
  const worktree = await worktreeOf(request, name);
  // As above, the test writes what the unsandboxed agent may not.
  writeFileSync(join(worktree, 'notes.md'), '# Notes\n\nFrom the session.\n');
  git(worktree, 'commit', '-qam', 'Session notes');

  // Main moves on: the same line, and a file the session never touches.
  writeFileSync(join(repo, 'notes.md'), '# Notes\n\nFrom main.\n');
  writeFileSync(join(repo, 'main-only.md'), 'line\n'.repeat(50));
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'Main notes');
  git(repo, 'push', '-q', bare, 'main');

  await page.reload();
  await page.getByRole('button', { name: 'Open Pull Request' }).click();
  await page.getByRole('button', { name: 'Resolve Conflicts' }).click();
  await expect(page.getByText('Both sides changed notes.md.', { exact: true })).toBeVisible();

  // The merge waits in the worktree: main's own fifty lines are not the session's changes.
  await expect(page.getByRole('button', { name: 'Merging main' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Changes: 1 file/ })).toBeVisible();
  expect(readFileSync(join(worktree, 'notes.md'), 'utf8')).toContain('<<<<<<<');
  writeFileSync(join(worktree, 'notes.md'), '# Notes\n\nFrom main.\nFrom the session.\n');
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.fill('Keep both lines');
  await composer.press('Enter');
  await expect(page.getByText('Merged main and pushed.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Changes: 1 file, 1 added/ })).toBeVisible();

  await page.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Merged into main' })).toBeVisible();
  expect(git(bare, 'show', 'main:notes.md')).toBe('# Notes\n\nFrom main.\nFrom the session.');
});
