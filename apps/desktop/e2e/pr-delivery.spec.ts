import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { daemonUrl } from './daemon-url';
import { E2E_DIR, WORKER_INDEX, workerDir } from './paths';
import { test } from './routed-test';
import { auth, createRepository } from './shape-project';

// Core flow 12: a task delivered by pull request. The project's origin is github.com/acme/widgets, which a
// global git config sends to a bare repository on disk, and its `gh` is fake-gh.mjs. The stand-in reports a
// failed required check until the pull request's branch moves, so the daemon's CI fix is what turns it
// green, and then auto-merge squash-merges it.

const Id = z.looseObject({ id: z.string() });

const TITLE = 'Ship the widget notes';
const FIX_TITLE = `Fix CI: build on ${TITLE}`;
const PR_URL = 'https://github.com/acme/widgets/pull/1';
// Each step waits on a lane or on the daemon's pull-request watch, which the daemon's events push to the page.
const STEP_MS = 60_000;

/** A repository whose origin is the GitHub one, served by a bare repository the stand-in merges into. */
function publishRepository(repo: string): void {
  createRepository(repo, {}, true);
  const bare = `${repo}-origin.git`;
  const dir = workerDir(WORKER_INDEX);
  const empty = join(dir, 'empty-gitconfig');
  writeFileSync(empty, '');
  writeFileSync(
    join(dir, 'gitconfig'),
    `[url "${bare}"]\n\tinsteadOf = https://github.com/acme/widgets.git\n`,
  );
  writeFileSync(join(dir, 'fake-gh.json'), JSON.stringify({ bare }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: empty,
  };
  execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/acme/widgets.git'], {
    cwd: repo,
    env,
    stdio: 'ignore',
  });
}

async function startDelivery(request: APIRequestContext, repo: string): Promise<string> {
  const project = await request.post(`${daemonUrl}/projects`, {
    headers: auth,
    data: {
      name: 'pr-delivery',
      repoPath: repo,
      gateCommand: 'true',
      areas: [{ name: 'repo', globs: ['**'] }],
      handoffPct: 40,
      nudgePct: 50,
      delivery: 'pull_request',
      prTitlePrefix: 'feat(app)',
      workspaceMode: 'worktree',
      defaultRigor: 'light',
    },
  });
  expect(project.ok()).toBe(true);
  const projectId = Id.parse(await project.json()).id;
  const task = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: TITLE, acceptanceCriteria: ['the file is written'], areas: ['repo'] },
  });
  expect(task.ok()).toBe(true);
  const batch = await request.post(`${daemonUrl}/projects/${projectId}/batches`, {
    headers: auth,
    data: { title: TITLE, taskIds: [Id.parse(await task.json()).id] },
  });
  expect(batch.ok()).toBe(true);
  return projectId;
}

test('a task is delivered by pull request: a failed check, the CI fix, green checks and the merge', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const repo = join(E2E_DIR, 'pr-delivery-repo');
  publishRepository(repo);
  const projectId = await startDelivery(request, repo);

  await claudeIsInstalled(page);
  await page.addInitScript((id: string) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');

  // By the exact title: once the CI fix is filed, this card's own line names the fix task, so its text
  // holds "Fix CI" too, and the fix task's title holds this one.
  const card = page
    .getByTestId('task-card')
    .filter({ has: page.getByText(TITLE, { exact: true }) });
  await card.click();
  const drawer = page.getByRole('dialog', { name: 'Task' });
  const ci = drawer.getByTestId('ci-line');

  // The pull request is opened, and its required check fails.
  await expect(drawer.locator(`a[href="${PR_URL}"]`).first()).toBeVisible({ timeout: STEP_MS });
  await expect(ci).toContainText('CI failed: build', { timeout: STEP_MS });
  await expect(ci).toHaveAttribute('data-color', 'red');

  // The daemon files its CI fix, which pushes to the pull request's branch.
  await expect(ci).toContainText(`fixing in "${FIX_TITLE}"`, { timeout: STEP_MS });

  // The check passes, and the pull request merges.
  await expect(ci).toContainText('CI passed', { timeout: STEP_MS });
  await expect(ci).toHaveAttribute('data-color', 'green');
  await expect(ci).toContainText('Merged', { timeout: STEP_MS });

  await page.keyboard.press('Escape');
  const done = page.getByRole('list', { name: 'Done tasks' });
  // Exact: the fix task's title holds this one, and it is in Done too.
  await expect(done.getByRole('listitem', { name: TITLE, exact: true })).toBeVisible({
    timeout: STEP_MS,
  });
});
