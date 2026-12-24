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
async function openPlanCard(page: Page, planText: string) {
  // A sent-back plan's row stays until its answer lands, and the newest is first in the list; the plan itself
  // is read in the content beside it.
  const row = page
    .getByRole('option', { name: /A task's plan is ready\. Start building\?/ })
    .first();
  await row.click();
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
  await openPlanCard(page, planText);
  await expect(
    page.getByRole('option', { name: /A task's plan is ready\. Start building\?/ }),
  ).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Start Building', exact: true })).toBeVisible();
  // The bar says what each answer does, and Send Back is named by its effect.
  await expect(
    page.getByText('Start Building begins the work. Re-plan sends the plan back with your note.'),
  ).toBeVisible();

  // A held run holds no lane: the board says what the task waits on.
  await page.goto('/board');
  await expect(
    page.getByText('Waiting on your answer to "A task\'s plan is ready. Start building?"').first(),
  ).toBeVisible();
  await openPage(page, '/inbox', projectId);
  await openPlanCard(page, planText);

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
  await openPlanCard(page, 'PLAN FIRST: write notes/second.txt.');

  await page.getByRole('button', { name: 'Re-plan', exact: true }).click();
  const send = page.getByRole('button', { name: 'Send It Back' });
  await expect(send).toBeDisabled();
  await page.getByLabel('What Needs to Change in the Plan').fill('Add a header to the file.');
  await send.click();

  // The first plan's card leaves once its answer lands. Both plans' rows have the same name, so the new one is
  // opened only after that, or the click would land on the row that is leaving.
  await expect(
    page.getByRole('main').getByText('PLAN FIRST: write notes/second.txt.'),
  ).toBeHidden();

  // Plan runs again with the note, and Plan Review approves it; the new plan is a new card, whose
  // row is opened to read it.
  await openPlanCard(page, 'PLAN REVISED: write notes/second.txt with a header.');
  await expect(
    page.getByRole('option', { name: /A task's plan is ready\. Start building\?/ }),
  ).toHaveCount(1);

  // Finish the task so no card is left for the specs after this one.
  await page.getByRole('button', { name: 'Start Building', exact: true }).click();
  await page.getByRole('link', { name: /^Board/ }).click();
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: title }),
  ).toBeVisible();
});

/** A Standard task in a project of its own, not started. */
async function createStandard(
  request: APIRequestContext,
  project: string,
  title: string,
): Promise<{ projectId: string; taskId: string }> {
  const projectId = await createProject(request, project);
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
  return { projectId, taskId: Id.parse(await created.json()).id };
}

test('a Standard task its review stopped is finished by 10db; a check it left unmet shows on the task, with nothing in the Inbox', async ({
  page,
  request,
}) => {
  const title = 'Finish the stopped task';
  const { projectId, taskId } = await createStandard(request, 'prr-finished', title);
  // Its next failure would be the builder's at once, so an empty Inbox is not the thirty-minute wait.
  runSeed('seed-failed-history', resolve(E2E_DATA, '10db.sqlite'), JSON.stringify({ taskId }));
  const started = await request.post(`${daemonUrl}/tasks/${taskId}/start`, { headers: auth });
  expect(started.ok()).toBe(true);
  // Build, two rejections with the one round used up, then 10db's own try, which the review approves.
  await openPage(page, '/board', projectId);
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: title }),
  ).toHaveCount(1, { timeout: 60_000 });
  // Its last read found the criterion not met: the drawer says so in place of a tick, though the review passed.
  runSeed(
    'seed-open-check',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ taskId, note: "the change doesn't appear to do this" }),
  );
  await openPage(page, `/board?task=${taskId}`, projectId);
  const drawer = page.getByRole('dialog', { name: 'Task' });
  const criteria = drawer.getByRole('list', { name: 'Acceptance criteria' });
  await expect(criteria.getByText("Not met: the change doesn't appear to do this")).toBeVisible();
  await expect(drawer.getByText('1 of 1 not confirmed')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: /^Inbox/ }).click();
  await expect(page.getByRole('option', { name: new RegExp(title) })).toHaveCount(0);
  await expect(page.getByRole('option', { name: /merged work/ })).toHaveCount(0);
});

test('a Standard task 10db cannot finish reaches the builder as one card with the question and the finding', async ({
  page,
  request,
}) => {
  const title = 'Reject the standard task';
  const { projectId, taskId } = await createStandard(request, 'prr-rejected', title);
  // A first failure waits thirty minutes for 10db before it is the builder's; this journey is the builder
  // answering, so the task has an earlier failure that closed a moment ago, and its next one is theirs at once.
  runSeed('seed-failed-history', resolve(E2E_DATA, '10db.sqlite'), JSON.stringify({ taskId }));
  const started = await request.post(`${daemonUrl}/tasks/${taskId}/start`, { headers: auth });
  expect(started.ok()).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });

  // Two rejections with the one round used up, then two tries of 10db's own that change nothing: it stops
  // with the question it could not answer and the review's finding on one card, and nothing is shipped.
  await openPage(page, '/inbox', projectId);
  const row = page.getByRole('option', { name: new RegExp(title) });
  await row.click({ timeout: 60_000 });
  await expect(row).toHaveCount(1);
  const main = page.getByRole('main');
  await expect(main.getByText('10db needs an answer to finish a task').first()).toBeVisible();
  await expect(main.getByText('What should an empty list show?').first()).toBeVisible();
  // That 10db stopped trying is no reason to the builder, so the card gives none.
  await expect(main.getByTestId('card-why')).toHaveCount(0);
  await expect(main.getByText(/out of moves/i)).toHaveCount(0);
  // What the review found waits in Details until it is needed to answer.
  const finding = main.getByText('The empty state still has no test.').first();
  await expect(finding).toBeHidden();
  await page.getByRole('button', { name: 'Details · 1 finding' }).click();
  await expect(finding).toBeVisible();
  await expect(main.getByText(/10db tried it again twice by itself/).first()).toBeVisible();
  // Trying again as it stands is not recommended, and waits for the answer: 10db did that twice.
  const again = page.getByRole('radio', { name: /Try Again/ });
  await expect(again).not.toContainText('Recommended');
  await again.click();
  await expect(finding).toBeVisible();
  await expect(page.getByRole('button', { name: /Send Answer/ })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Note' }).fill('A short message.');
  await expect(page.getByRole('button', { name: /Send Answer/ })).toBeEnabled();
  // Factory asks for the same one decision, and its row opens this card.
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Factory/ })
    .click();
  const decisions = page.getByRole('region', { name: 'Needs you' });
  await expect(decisions.getByRole('button', { name: new RegExp(title) })).toHaveCount(1);
  await decisions.getByRole('button', { name: new RegExp(title) }).click();
  await expect(main.getByText('What should an empty list show?').first()).toBeVisible();
  await page.getByRole('link', { name: /^Board/ }).click();
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: title }),
  ).toHaveCount(0);
});
