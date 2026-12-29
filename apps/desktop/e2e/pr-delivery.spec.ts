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
import { selectProject } from './select-project';
import { gitEnv } from './isolated-git-env';

// Core flow 12: a task asked about, started and delivered by pull request. The project's origin is github.com/acme/widgets, which the
// daemon's fetches and pushes reach through fake-ssh.mjs, a bare repository on disk, and its `gh` is fake-gh.mjs. The stand-in reports a
// failed required check until the pull request's branch moves, so the daemon's CI fix is what turns it
// green, and then auto-merge squash-merges it.

const Id = z.looseObject({ id: z.string() });

const TITLE = 'Ship the widget notes';
const FIX_TITLE = `Fix CI: build on ${TITLE}`;
const COVERED_TITLE = 'Say who to ask about widgets';
const ORIGIN_URL = 'git@github.com:acme/widgets.git';
const PR_URL = 'https://github.com/acme/widgets/pull/1';
// Each step waits on a lane or on the daemon's pull-request watch, which the daemon's events push to the page.
const STEP_MS = 60_000;

/** A repository whose origin is the GitHub one, served by a bare repository the stand-in merges into. */
function publishRepository(repo: string): void {
  createRepository(repo, {}, true);
  const bare = `${repo}-origin.git`;
  const dir = workerDir(WORKER_INDEX);
  writeFileSync(join(dir, 'fake-gh.json'), JSON.stringify({ bare }));
  execFileSync('git', ['remote', 'set-url', 'origin', ORIGIN_URL], {
    cwd: repo,
    env: gitEnv,
    stdio: 'ignore',
  });
}

async function createDelivery(request: APIRequestContext, repo: string): Promise<string> {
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
    data: { title: TITLE, acceptanceCriteria: [], areas: ['repo'] },
  });
  expect(task.ok()).toBe(true);
  return projectId;
}

test('a task gets its acceptance criteria from its chat, is asked about, started from the answer, and delivered by pull request: a failed check, the CI fix, green checks and the merge', async ({
  page,
  request,
}) => {
  const repo = join(E2E_DIR, 'pr-delivery-repo');
  publishRepository(repo);
  const projectId = await createDelivery(request, repo);

  await claudeIsInstalled(page);
  await selectProject(page, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');

  // By the exact title: once the CI fix is filed, this card's own line names the fix task, so its text
  // holds "Fix CI" too, and the fix task's title holds this one.
  const card = page
    .getByTestId('task-card')
    .filter({ has: page.getByText(TITLE, { exact: true }) });
  await card.click();
  const drawer = page.getByRole('dialog', { name: 'Task' });
  const now = drawer.getByTestId('task-now');

  // It says nothing of what done means, so the drawer offers to suggest it. The chat's list is worked on under the
  // answer: one line is dropped, one is reworded, and what is left is on the task.
  await drawer
    .getByTestId('no-criteria')
    .getByRole('button', { name: 'Suggest Some', exact: true })
    .click();
  const answers = drawer.getByRole('region', { name: 'Discussion' });
  await expect(answers.getByText('Should the notes name a person or a team?')).toBeVisible();
  const list = drawer.getByRole('list', { name: 'Suggested acceptance criteria' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await list.getByRole('checkbox', { name: 'Keep suggestion 3' }).uncheck();
  await list.getByRole('textbox', { name: 'Suggestion 2' }).fill('The notes name the team to ask');
  await drawer.getByRole('button', { name: 'Add 2 Criteria' }).click();
  await expect(
    drawer.getByRole('list', { name: 'Acceptance criteria' }).getByRole('listitem'),
  ).toHaveText(['notes/widget.txt holds the notes', 'The notes name the team to ask']);
  await expect(list).toBeHidden();

  // The box at the foot of the drawer is one line until it is used, then offers the questions that fit the task.
  const ask = drawer.getByRole('textbox', { name: 'Ask about this task' });
  const suggested = drawer.getByRole('group', { name: 'Suggested questions' });
  await expect(ask).toBeVisible();
  await expect(suggested).toBeHidden();
  await ask.click();
  await suggested.getByRole('button', { name: 'Is anything unclear in it?' }).click();
  await expect(answers.getByText('it is ready to start')).toBeVisible();
  // Of the two actions the answer offers, only the one the task can take now is drawn; pressing it takes it.
  const offers = drawer.getByTestId('task-offers');
  await expect(offers.getByRole('button')).toHaveText(['Start']);
  await offers.getByRole('button', { name: 'Start' }).click();
  await expect(offers).toBeHidden();
  await drawer.getByRole('tab', { name: 'Brief' }).click();

  // The pull request is opened, and its required check fails.
  await expect(drawer.locator(`a[href="${PR_URL}"]`).first()).toBeVisible({ timeout: STEP_MS });
  await expect(now).toContainText('CI failed: build', { timeout: STEP_MS });

  // The daemon files its CI fix, which pushes to the pull request's branch: 10db is on it, so nothing is red.
  await expect(now).toContainText(`fixing in "${FIX_TITLE}"`, { timeout: STEP_MS });

  // The check passes, and the pull request merges.
  await expect(now).toContainText('Merged', { timeout: 2 * STEP_MS });
  await expect(now).toHaveAttribute('data-color', 'green');

  await page.keyboard.press('Escape');
  const done = page.getByRole('list', { name: 'Done tasks' });
  // Exact: the fix task's title holds this one, and it is in Done too.
  await expect(done.getByRole('listitem', { name: TITLE, exact: true })).toBeVisible({
    timeout: STEP_MS,
  });

  // Another task turns out to be in that pull request too: naming it marks the task done, and the drawer says so.
  const covered = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: COVERED_TITLE, acceptanceCriteria: [], areas: ['repo'] },
  });
  expect(covered.ok()).toBe(true);
  await page
    .getByTestId('task-card')
    .filter({ has: page.getByText(COVERED_TITLE, { exact: true }) })
    .click();
  await drawer.getByRole('button', { name: 'Task menu' }).click();
  await page.getByRole('menuitem', { name: 'Mark Done' }).click();
  const marking = page.getByRole('dialog', { name: 'Mark Done' });
  await marking.getByRole('textbox', { name: 'Pull Request URL' }).fill(PR_URL);
  await marking.getByRole('button', { name: 'Mark Done' }).click();
  await expect(now).toContainText('PR #1 did it');
  await expect(now.locator(`a[href="${PR_URL}"]`)).toBeVisible();
});
