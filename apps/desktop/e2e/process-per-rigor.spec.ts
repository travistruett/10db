import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { daemonUrl } from './daemon-url';
import { E2E_DATA } from './paths';
import { runSeed } from './run-seed';
import { auth, createProject } from './shape-project';

// Each rigor's process through the real daemon and the fake agent (script-book.json, keyed by task
// title): the row drawer on Settings › Playbook, then a Critical task that waits for the builder's
// approval of its plan, with Send Back. Core flows 7 and 10; each task has its own project.

const Id = z.looseObject({ id: z.string() });

test.describe.configure({ mode: 'serial' });

async function openPage(page: Page, path: string, projectId?: string): Promise<void> {
  await claudeIsInstalled(page);
  if (projectId !== undefined)
    await page.addInitScript((id: string) => {
      window.localStorage.setItem('tendb.project', JSON.stringify(id));
    }, projectId);
  await page.goto(path);
}

/** A project with one Critical task, started; its steps are the Critical row's, the global default. */
async function startCritical(
  request: APIRequestContext,
  project: string,
  title: string,
): Promise<string> {
  const projectId = await createProject(request, project);
  const created = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: {
      title,
      acceptanceCriteria: ['the file is written'],
      areas: ['repo'],
      rigor: 'critical',
    },
  });
  expect(created.ok()).toBe(true);
  const started = await request.post(
    `${daemonUrl}/tasks/${Id.parse(await created.json()).id}/start`,
    {
      headers: auth,
    },
  );
  expect(started.ok()).toBe(true);
  return projectId;
}

/** The one plan card, opened in the Inbox. */
async function openPlanCard(page: Page, title: string, planText: string) {
  // A sent-back plan's row stays until its answer lands, so the row is the one that quotes this plan.
  const row = page
    .getByRole('option', { name: new RegExp(`Plan ready for you to approve: ${title}`) })
    .filter({ hasText: planText });
  // The row's second line quotes the plan's first words, so the plan is read in the content beside it.
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('main').getByText(planText)).toBeVisible();
  return row;
}

test('a rigor row shows its process in its drawer, and an edit changes the row header and resets', async ({
  page,
  request,
}) => {
  // Alone, the window opens on the first run until a project exists.
  const projectId = await createProject(request, 'prr-settings');
  await page.setViewportSize({ width: 1280, height: 900 });
  await openPage(page, '/settings/playbook', projectId);
  const main = page.getByRole('main');
  const standard = main.getByRole('button', { name: 'Standard steps' });
  await expect(standard).toContainText('1 round · resumed fix');

  await main.getByRole('button', { name: 'Critical steps' }).click();
  const critical = page.getByRole('dialog', { name: 'Critical: process' });
  await expect(
    critical.getByRole('radiogroup', { name: 'Review Rounds' }).getByRole('radio', { name: '2' }),
  ).toBeChecked();
  await expect(critical.getByRole('combobox', { name: 'A Send-Back Is Fixed By' })).toHaveValue(
    'A fresh build session',
  );
  await expect(
    critical.getByRole('switch', { name: 'The Builder Approves the Plan' }),
  ).toBeChecked();
  // The drawer fades in as it slides; axe would measure contrast mid-fade.
  await expect(critical).toHaveCSS('opacity', '1');
  await critical.getByRole('button', { name: 'Done' }).click();
  await expect(critical).toBeHidden();

  await standard.click();
  const drawer = page.getByRole('dialog', { name: 'Standard: process' });
  await drawer
    .getByRole('radiogroup', { name: 'Review Rounds' })
    .getByText('2', { exact: true })
    .click();
  await expect(standard).toContainText('2 rounds · resumed fix');
  await drawer.getByRole('button', { name: 'Reset: review rounds' }).click();
  await expect(standard).toContainText('1 round · resumed fix');
  await expect(
    drawer.getByRole('radiogroup', { name: 'Review Rounds' }).getByRole('radio', { name: '1' }),
  ).toBeChecked();

  // Settings search finds a setting in the other scope and opens its section.
  await drawer.getByRole('button', { name: 'Done' }).click();
  await expect(drawer).toBeHidden();

  // Every kind fails at the review limit, so a kind has no switch for it.
  await main.getByRole('tab', { name: 'Kinds' }).click();
  await page.getByRole('button', { name: 'Add Kind' }).click();
  const kindDrawer = page.getByRole('dialog', { name: 'Add Kind' });
  await expect(kindDrawer.getByRole('switch', { name: 'Always Reviewed' })).toBeVisible();
  await expect(kindDrawer.getByRole('switch', { name: 'Fails at the Round Limit' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  const search = page.getByRole('textbox', { name: 'Search settings' });
  await search.fill('base branch');
  await page.getByRole('button', { name: /^Base Branch/ }).click();
  await expect(page).toHaveURL(/\/settings\/general/);
  await expect(search).toHaveValue('');
});

test('a Critical task waits for the plan to be approved, then builds and finishes', async ({
  page,
  request,
}) => {
  const title = 'Pair the device';
  const projectId = await startCritical(request, 'prr-approve', title);
  await page.setViewportSize({ width: 1280, height: 900 });
  await openPage(page, '/inbox', projectId);

  // Plan and Plan Review approved; Build has not started, so the plan is the only card for the task.
  const planText = 'PLAN ONE: write notes/pair.txt.';
  await openPlanCard(page, title, planText);
  await expect(page.getByRole('option', { name: /Plan ready for you to approve/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Start Building', exact: true })).toBeVisible();
  // The bar says what each answer does, and Send Back is named by its effect.
  await expect(
    page.getByText('Start Building begins the work. Re-plan sends the plan back with your note.'),
  ).toBeVisible();

  // A held run holds no lane: the board says what the task waits on.
  await page.goto('/board');
  await expect(
    page.getByText(`Waiting on your answer to "Plan ready for you to approve: ${title}"`).first(),
  ).toBeVisible();
  await openPage(page, '/inbox', projectId);
  await openPlanCard(page, title, planText);

  await page.getByRole('button', { name: 'Start Building', exact: true }).click();
  await expect(page.getByRole('main').getByText(planText)).toBeHidden();

  // Build commits, Review and QA approve, and the task is done.
  await page.getByRole('link', { name: /^Board/ }).click();
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: title }),
  ).toBeVisible();
});

test('Send Back needs a note, and with one plans again', async ({ page, request }) => {
  const title = 'Pair the second device';
  const projectId = await startCritical(request, 'prr-send-back', title);
  await page.setViewportSize({ width: 1280, height: 900 });
  await openPage(page, '/inbox', projectId);
  await openPlanCard(page, title, 'PLAN FIRST: write notes/second.txt.');

  await page.getByRole('button', { name: 'Re-plan', exact: true }).click();
  const send = page.getByRole('button', { name: 'Send It Back' });
  await expect(send).toBeDisabled();
  await page.getByLabel('What Needs to Change in the Plan').fill('Add a header to the file.');
  await send.click();

  // Plan runs again with the note, and Plan Review approves it; the new plan is a new card, whose
  // row is opened to read it. The first plan's card is gone.
  await openPlanCard(page, title, 'PLAN REVISED: write notes/second.txt with a header.');
  await expect(
    page.getByRole('main').getByText('PLAN FIRST: write notes/second.txt.'),
  ).toBeHidden();
  await expect(page.getByRole('option', { name: /Plan ready for you to approve/ })).toHaveCount(1);

  // Finish the task so no card is left for the specs after this one.
  await page.getByRole('button', { name: 'Start Building', exact: true }).click();
  await page.getByRole('link', { name: /^Board/ }).click();
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: title }),
  ).toBeVisible();
});

test('a Standard task whose review still rejects after its last round fails with one card naming the finding', async ({
  page,
  request,
}) => {
  const title = 'Reject the standard task';
  const projectId = await createProject(request, 'prr-rejected');
  const created = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: {
      title,
      acceptanceCriteria: ['the file is written'],
      areas: ['repo'],
      rigor: 'standard',
    },
  });
  expect(created.ok()).toBe(true);
  const taskId = Id.parse(await created.json()).id;
  // A first failure waits thirty minutes for 10db before it is the builder's; this journey is the builder
  // answering, so the task has an earlier failure that closed a moment ago, and its next one is theirs at once.
  runSeed('seed-failed-history', resolve(E2E_DATA, '10db.sqlite'), JSON.stringify({ taskId }));
  const started = await request.post(`${daemonUrl}/tasks/${taskId}/start`, { headers: auth });
  expect(started.ok()).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });

  // Build, a review that rejects, the fix, and a review that rejects again with the one round used up:
  // the run stops with the review's finding on one card, and nothing is filed or shipped.
  await openPage(page, '/inbox', projectId);
  const row = page.getByRole('option', { name: new RegExp(`Task failed: ${title}`) });
  await row.click();
  const main = page.getByRole('main');
  await page.getByRole('button', { name: 'Details' }).click();
  await expect(main.getByText('Reviewer found')).toBeVisible();
  await expect(main.getByText('The empty state still has no test.').first()).toBeVisible();
  await expect(main.getByText('Blocking', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('option', { name: new RegExp(`Task failed: ${title}`) })).toHaveCount(
    1,
  );
  // The first line names the finding. Try Again is recommended with its reason and already picked, and
  // its note holds what the next run is told; any other answer starts with an empty note.
  await expect(main.getByText(/step found \d+ blocking issues?\b/)).toBeVisible();
  const again = page.getByRole('radio', { name: /Try Again/ });
  await expect(again).toBeChecked();
  await expect(again).toContainText('Recommended');
  await expect(again).toContainText('The findings name what to change');
  const note = page.getByRole('textbox', { name: 'Note' });
  await expect(note).toHaveValue(/The empty state still has no test\./);
  await page.getByRole('radio', { name: /Later/ }).click();
  await expect(note).toHaveValue('');
  await page.getByRole('link', { name: /^Board/ }).click();
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: title }),
  ).toHaveCount(0);
});
