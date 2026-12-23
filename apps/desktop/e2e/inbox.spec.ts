import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { ANSWERER_HEADER, Answerer, ToolName } from '@10db/contracts';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { E2E_DATA, E2E_DIR } from './paths';
import { runSeed } from './run-seed';
import { test } from './routed-test';
import { auth, createProject } from './shape-project';
import { selectProject } from './select-project';

// Core flow 3: the builder answers Inbox cards from the keyboard. The questions are written into the
// idle daemon's database, into a project of their own, and answered again when the spec ends so no
// later spec reads them. The phone flow, which answers a card from a phone paired through the share
// listener, is `inbox-phone.spec.ts`.

const PROJECT_NAME = 'e2e-inbox';

const OpenCards = z.array(
  z.looseObject({
    id: z.string(),
    projectId: z.string(),
    title: z.string(),
    options: z.array(z.looseObject({ label: z.string() })),
    detail: z.record(z.string(), z.unknown()).nullish(),
    work: z.looseObject({ title: z.string() }).nullish(),
  }),
);

const OpenPage = z.looseObject({ items: OpenCards });

test.describe.configure({ mode: 'serial' });

let projectId = '';
let oomProjectId = '';
/** A guardrail file the project's repository commits, which a lane's write changes in the stray-write check. */
const WORKFLOW = '.github/workflows/ci.yml';

/** Answers every card this spec left open, so later specs read no stray cards. */
async function resolveOwnCards(request: APIRequestContext): Promise<void> {
  const response = await request.get(`${daemonUrl}/inbox?state=OPEN`, {
    headers: auth,
    maxRetries: 2,
  });
  const own = OpenCards.parse(await response.json()).filter(
    (card) => card.projectId === projectId || card.projectId === oomProjectId,
  );
  for (const card of own) {
    // An out-of-moves card's first answer starts more work; Drop It ends it. A read card's Allow is the
    // builder's alone, which this request is not; Deny is anyone's.
    const choice =
      card.options.find((option) => option.label === 'Drop It' || option.label === 'deny') ??
      card.options[0];
    const answered = await request.post(`${daemonUrl}/inbox/${card.id}/answer`, {
      headers: auth,
      // A flag closes on any word; a question needs one of its options, and records nothing.
      data: choice === undefined ? { choice: 'dismissed' } : { choice: choice.label, record: null },
    });
    expect(answered.ok()).toBe(true);
  }
}

const SystemAnswer = z.looseObject({
  tools: z.array(
    z.looseObject({
      name: z.string(),
      path: z.string().nullable(),
      version: z.string().nullable(),
    }),
  ),
});

/**
 * The rail's badge counts 10db's own cards, one for each tool the system check does not find, and the check's
 * answer changes as it settles. With every tool found, the badge is the daemon's count. `missing` is reported
 * not found, which is one card of 10db's own.
 */
async function toolsAreInstalled(page: Page, missing?: ToolName): Promise<void> {
  await page.route(`${daemonUrl}/system*`, async (route) => {
    const response = await route.fetch({ maxRetries: 2 });
    const body = SystemAnswer.parse(await response.json());
    for (const tool of body.tools) {
      if (tool.name === missing) {
        tool.path = null;
        tool.version = null;
        continue;
      }
      tool.path ??= `/usr/local/bin/${tool.name}`;
      tool.version ??= '1.0.0';
    }
    await route.fulfill({ response, json: body });
  });
}

const PageTotal = z.looseObject({ total: z.number() });

/** How many rows Open holds for the spec's project. */
async function openTotal(request: APIRequestContext): Promise<number> {
  const response = await request.get(
    `${daemonUrl}/inbox/page?state=open&pageSize=1&project=${projectId}`,
    { headers: auth, maxRetries: 2 },
  );
  return PageTotal.parse(await response.json()).total;
}

const rowsOf = (page: Page) => page.locator('[data-inbox-row]');
const inboxUrl = (search: string) => `/inbox?project=${projectId}${search}`;

test.beforeAll(async ({ request }) => {
  projectId = await createProject(
    request,
    PROJECT_NAME,
    [{ name: 'greeting', globs: ['src/greeting/**'] }],
    { [WORKFLOW]: 'on: push\n' },
  );
});

test.afterAll(async ({ request }) => {
  await resolveOwnCards(request);
});

test('answering a question with a digit and Enter selects the next row and lowers the badge, which counts a row once', async ({
  page,
  request,
}) => {
  for (const title of ['Keep the cache?', 'Retry the sync?', 'Show the banner?']) {
    runSeed(
      'seed-question-card',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        title,
        body: 'Seeded for the answer check.',
        options: [
          { label: 'Yes', description: '' },
          { label: 'No', description: '' },
        ],
      }),
    );
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await toolsAreInstalled(page);
  await page.goto(inboxUrl('&kind=question'));
  await expect(rowsOf(page)).toHaveCount(3);
  const badge = page.getByRole('navigation').getByRole('link', { name: /^Inbox/ });
  // The badge reads its number twice, once for the eye and once for assistive tech: the phrase is the whole count.
  const count = async (): Promise<number> =>
    Number(
      /^(\d+) open cards?/i.exec(await badge.getByText(/open cards?/i).innerText())?.[1] ?? '0',
    );
  // The badge also counts 10db's own cards, which arrive as its system check settles: read it once it has.
  let before = await count();
  await expect
    .poll(
      async () => {
        const previous = before;
        before = await count();
        return before === previous;
      },
      { intervals: [1500] },
    )
    .toBe(true);
  expect(before).toBeGreaterThanOrEqual(3);
  await expect(rowsOf(page).first()).toHaveAttribute('aria-selected', 'true');
  // A card with answers and no brief keeps its whole body above them: nothing else says what they do.
  await expect(page.getByRole('main').getByText('Seeded for the answer check.')).toBeVisible();
  await page.keyboard.press('1');
  await page.keyboard.press('Enter');
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(rowsOf(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(rowsOf(page).first()).toContainText('Retry the sync?');
  await expect.poll(count).toBe(before - 1);

  // Three identical flags are one row, and one in the daemon's total and the badge.
  const totalBefore = await openTotal(request);
  runSeed(
    'seed-inbox-cards',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, count: 3, state: 'open', grouped: 1 }),
  );
  expect(await openTotal(request)).toBe(totalBefore + 1);
  await page.goto(inboxUrl('&kind=flag'));
  const grouped = rowsOf(page).filter({ hasText: 'repeated' });
  await expect(grouped).toHaveCount(1);
  await expect(grouped).toContainText('×3');
  await expect.poll(count).toBe(before);
  // 10db's own card is a row above the daemon's and one more in the badge.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await toolsAreInstalled(page, ToolName.Git);
  await page.goto(inboxUrl(''));
  await expect(rowsOf(page).first()).toContainText(`${ToolName.Git} was not found`);
  await expect.poll(count).toBe(before + 1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('questions a run already went ahead on share one row under Updates that no badge counts, and each is answered from it', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await toolsAreInstalled(page);
  await page.goto(inboxUrl(''));
  const badge = page.getByRole('navigation').getByRole('link', { name: /^Inbox/ });
  const count = async (): Promise<number> =>
    Number(
      /^(\d+) open cards?/i.exec(await badge.getByText(/open cards?/i).innerText())?.[1] ?? '0',
    );
  // The badge also counts 10db's own cards, which arrive as its system check settles: read it once it has.
  let before = await count();
  await expect
    .poll(
      async () => {
        const previous = before;
        before = await count();
        return before === previous;
      },
      { intervals: [1500] },
    )
    .toBe(true);
  const totalBefore = await openTotal(request);

  for (const n of [1, 2, 3]) {
    runSeed(
      'seed-assumed-question',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        taskTitle: `Settle assumed question ${String(n)}`,
        area: 'greeting',
        question: `Assumed e2e: which notice period for case ${String(n)}?`,
        options: ['Thirty days', 'Sixty days'],
        assumed: 'Thirty days',
        undo: 'change the constant back',
        // A landed run holds no lane, so the seeded runs never starve later specs of this project's lanes.
        landed: true,
      }),
    );
  }

  // Three assumed questions are one row that names the count, and neither the daemon's total nor the badge moves.
  // Decisions has none of them.
  await page.goto(inboxUrl(''));
  await expect(rowsOf(page).first()).toBeVisible();
  await expect(rowsOf(page).filter({ hasText: /10db went ahead/ })).toHaveCount(0);
  await page.goto(inboxUrl('&state=updates'));
  const assumed = rowsOf(page).filter({ hasText: '10db went ahead on 3 questions' });
  await expect(assumed).toHaveCount(1);
  expect(await openTotal(request)).toBe(totalBefore);
  expect(await count()).toBe(before);

  // Opening it lists each question with the answer its run took and how to undo it.
  await assumed.click();
  const questions = page.getByRole('article', { name: /Assumed e2e: which notice period/ });
  await expect(questions).toHaveCount(3);
  await expect(questions.first()).toContainText('It went with: Thirty days');
  await expect(questions.first()).toContainText('To undo: change the constant back');
  await page.screenshot({ path: resolve(E2E_DIR, 'updates-went-ahead.png') });

  // Change the Answer offers the question's options, starting on the one the run took; answering takes it out of
  // the row, which keeps the others. The rest are answered so no later test reads them.
  for (const left of [2, 1, 0]) {
    await page.getByRole('button', { name: 'Change the Answer' }).first().click();
    await expect(page.getByRole('radio', { name: /Keep: Thirty days/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /Sixty days/ })).toBeVisible();
    await page.getByRole('button', { name: 'Send Answer' }).click();
    // The answered question leaves with its Send Answer, and the others stay as they were.
    await expect(page.getByRole('button', { name: 'Send Answer' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change the Answer' })).toHaveCount(left);
  }
  await expect(rowsOf(page).filter({ hasText: /10db went ahead/ })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a product call reads as the builder’s call, and an unproven out of moves card names its attempts', async ({
  page,
}) => {
  const title = 'Your call: Greet by name';
  runSeed(
    'seed-question-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      title,
      body: 'Seeded for the product-call check.',
      productCall: true,
      acceptance: {
        criteria: [
          {
            criterion: 'The greeting names the user',
            verdict: 'not_met',
            note: 'read as not met',
          },
          { criterion: 'It falls back to "there"', verdict: 'unclear', note: 'read as unclear' },
          { criterion: 'It is one line', verdict: 'met', note: 'read as met' },
        ],
        unasked: 'It also logs the name.',
        sentBack: false,
      },
    }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl('&kind=acceptance'));
  const card = rowsOf(page).filter({ hasText: title });
  await card.click();
  // On the Mac's pane the fold starts open under its counts; the met check is not listed.
  await expect(page.getByRole('button', { name: '2 not confirmed, 1 extra' })).toBeVisible();
  await expect(page.getByText('The greeting names the user')).toBeVisible();
  await expect(page.getByText('It is one line')).toHaveCount(0);
  // It is the builder's call, and its answers say so; the old check's words are gone.
  await expect(
    page.getByText(
      'Already shipped. Right As It Is leaves it as it is. Not Needed stops asking for it. Change It files a task with your note.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Not Needed/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Looks Done/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Needs Work/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Change It/ })).toBeVisible();
  await page.getByRole('button', { name: /^Right As It Is/ }).click();
  await expect(card).toHaveCount(0);

  // A landed run's checks that 10db could not prove after its fix tasks: the card names the attempts and offers
  // File a Fix Task (Spend More Attempts), File a Fix With a Note (Change the Task) and Stop Checking These
  // (Drop It). Only the builder answers it.
  const unproven =
    'Landed, but "The greeting names the user" on Greet by name is unproven after 3 attempts';
  runSeed(
    'seed-question-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      title: unproven,
      body: 'Seeded for the unproven check.',
      unproven: { criteria: ['The greeting names the user'], attempts: 3 },
    }),
  );
  await page.goto(inboxUrl(''));
  const unprovenRow = rowsOf(page).filter({ hasText: unproven });
  await unprovenRow.click();
  await expect(page.getByTestId('card-owns')).toContainText('Out of Moves');
  // The sentence adds to the title, so it shows first; what 10db did folds away under Details.
  await expect(page.getByTestId('brief-happened')).toBeVisible();
  await expect(page.getByRole('radio', { name: /File a Fix Task/ })).toBeVisible();
  await expect(page.getByTestId('brief-did')).toBeHidden();
  await page.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByTestId('brief-did')).toBeVisible();
  await expect(page.getByTestId('brief-happened')).toBeVisible();
  // The list row previews the body too, so the line is read inside the Details region.
  await expect(
    page
      .getByRole('region', { name: 'Details' })
      .getByText('they are still not met after 3 attempts'),
  ).toBeVisible();
  await expect(page.getByRole('radio', { name: /File a Fix Task/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /File a Fix With a Note/ })).toBeVisible();
  await page.getByRole('radio', { name: /Stop Checking These/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(unprovenRow).toHaveCount(0);
});

test('a builder card opens with its four lines and plain buttons, on the desktop and a phone', async ({
  page,
}) => {
  const title = "10db couldn't confirm this is done: Say hello";
  runSeed(
    'seed-question-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      title,
      body: 'Seeded for the brief check.',
      options: [
        { label: 'accept', description: 'The work is right as it is.', undo: 'no' },
        {
          label: 'send_back',
          description: 'Files a task to fix what is missing.',
          undo: 'yes',
          needsNote: true,
        },
      ],
      acceptance: {
        criteria: [
          { criterion: 'The greeting names the user', verdict: 'unclear', note: 'unclear' },
        ],
        unasked: null,
        sentBack: false,
      },
      brief: {
        happened: 'The work shipped, but 10db could not confirm one check.',
        yours: 'Only you can say whether it counts as done.',
        did: ['Read the change against its one check.'],
        ifLeft: 'It stays in your Inbox; nothing else waits on it.',
      },
    }),
  );
  for (const size of [
    { width: 1280, height: 900, pick: true },
    { width: 390, height: 844, pick: false },
  ]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(inboxUrl('&kind=acceptance'));
    // On a phone the list is a sheet that starts closed, and the filter leaves this one card, which is selected.
    if (size.pick) await rowsOf(page).filter({ hasText: title }).click();
    const brief = page.getByTestId('card-brief');
    await expect(brief.getByTestId('brief-happened')).toContainText('could not confirm one check');
    await expect(brief.getByTestId('brief-yours')).toContainText('Only you can say');
    await expect(brief.getByTestId('brief-if-left')).toContainText('stays in your Inbox');
    const buttons = brief.getByTestId('brief-buttons');
    await expect(buttons).toContainText('Looks Done');
    await expect(buttons).toContainText('Needs your note.');
    await expect(buttons).not.toContainText('send_back');
    await expect(buttons).not.toContainText('accept');
  }
  // At the phone's width the list is a closed sheet, so no row shows whether or not the answer landed, and the
  // page closing cancels a request still in flight, which leaves the card open for the spec's teardown to be
  // refused: the daemon has answered before the test ends.
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && /\/inbox\/[^/]+\/answer$/.test(response.url()),
  );
  await page.getByRole('button', { name: /^Looks Done/ }).click();
  expect((await answered).ok()).toBe(true);
  await expect(rowsOf(page).filter({ hasText: title })).toHaveCount(0);

  // A permission card keeps the call it allows in view beside its brief, with no Details to open. Spec
  // teardown answers it.
  const folder = '/Users/builder/Projects/other-project/docs';
  runSeed(
    'seed-question-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      title: 'Allow Read?',
      body: folder,
      options: [
        { label: 'allow_once', description: 'Allow this call once' },
        { label: 'deny', description: 'Deny; your note is passed to the agent' },
      ],
      permission: {
        toolName: 'Read',
        summary: folder,
        why: 'Claude Code: the vendor notes are there.',
        consequence: 'Always Allow Here lets every later session read this folder.',
      },
      brief: {
        happened: 'The session asked to read a folder outside what it may read without asking.',
        yours: 'Only you can open it.',
        did: ['Held the call: it has not run.'],
        ifLeft: 'The task pauses with this card open.',
      },
    }),
  );
  for (const size of [
    { width: 1280, height: 900, pick: true },
    { width: 390, height: 844, pick: false },
  ]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(inboxUrl('&kind=permission'));
    if (size.pick) await rowsOf(page).filter({ hasText: 'Allow Read?' }).click();
    await expect(page.getByTestId('brief-happened')).toContainText('asked to read a folder');
    // The whole path is on the card before any click, though the card has the agent's reason as a row of its own.
    await expect(page.locator('pre').filter({ hasText: folder })).toBeVisible();
    await expect(page.getByText('the vendor notes are there')).toBeVisible();
    // Why it is the builder's, what 10db found and what leaving it does fold under Details, the one closed section.
    await expect(page.getByTestId('brief-yours')).toBeHidden();
    await expect(page.getByTestId('brief-if-left')).toBeHidden();
    await page.getByRole('button', { name: 'Details', exact: true }).click();
    await expect(page.getByTestId('brief-yours')).toBeVisible();
    await expect(page.getByTestId('brief-if-left')).toContainText('The task pauses');
  }
});

test('an agent answers an acceptance card for the builder only once they let it in Settings', async ({
  page,
  request,
}) => {
  const title = "10db couldn't confirm this is done: Wave goodbye";
  runSeed(
    'seed-question-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      title,
      body: 'Seeded for delegation.',
      options: [
        { label: 'accept', description: 'The work is right as it is' },
        { label: 'drop', description: 'Take the criterion off the task' },
        { label: 'send_back', description: 'Send it back with a note' },
      ],
      acceptance: {
        criteria: [{ criterion: 'It waves', verdict: 'not_met', note: 'read as not met' }],
        unasked: null,
        sentBack: false,
      },
    }),
  );
  const open = OpenCards.parse(
    await (await request.get(`${daemonUrl}/inbox?state=OPEN`, { headers: auth })).json(),
  );
  const cardId = open.find((card) => card.projectId === projectId && card.title === title)?.id;
  expect(cardId).toBeDefined();
  const agentDrops = () =>
    request.post(`${daemonUrl}/inbox/${cardId ?? ''}/answer`, {
      headers: { ...auth, [ANSWERER_HEADER]: Answerer.Agent },
      data: { choice: 'drop', record: null },
    });
  expect((await agentDrops()).status()).toBe(400);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings/lane-permissions');
  await page.getByLabel('Acceptance', { exact: true }).check();
  await page.getByRole('combobox', { name: 'Projects', exact: true }).click();
  await page.getByRole('option', { name: PROJECT_NAME }).click();
  const delegation = page.getByRole('switch', { name: 'Let an Agent Answer for You' });
  // Mantine draws the switch's track over its input, so a plain click is intercepted in WebKit.
  // The switch follows the daemon's answer, so it flips after the click, not with it: `check()` would throw.
  await delegation.click({ force: true });
  await expect(delegation).toBeChecked();
  await expect(page.getByText(/^On until /)).toBeVisible();
  try {
    expect((await agentDrops()).ok()).toBe(true);
    await page.goto(inboxUrl('&state=resolved'));
    await rowsOf(page).filter({ hasText: title }).click();
    await expect(page.getByText(/Answered by an agent on your behalf: Not Needed/)).toBeVisible();
    await page.goto(`/factory?project=${projectId}`);
    await page.getByRole('button', { name: 'Activity', exact: true }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Activity' })
        .getByRole('button', { name: /An agent answered for you: .*Wave goodbye/ }),
    ).toBeVisible();
  } finally {
    // Later specs run with delegation off.
    // The switch is drawn off until the setting is read, and a forced click before that changes nothing.
    await page.goto('/settings/lane-permissions');
    await expect(delegation).toBeChecked();
    await delegation.click({ force: true });
    await expect(delegation).not.toBeChecked();
  }
});

test('a lane edit to a guardrail file shows its diff, and Revert puts the committed file back', async ({
  page,
}) => {
  const root = join(E2E_DIR, `${PROJECT_NAME}-repo`);
  const file = join(root, WORKFLOW);
  writeFileSync(file, 'on: pull_request\n');
  const title = 'A task changed your CI workflows. Keep the change?';
  runSeed(
    'seed-question-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      title,
      body: WORKFLOW,
      options: [
        { label: 'Keep', description: 'Stop flagging this exact content at this path' },
        { label: 'Revert', description: 'Put back the committed file' },
      ],
      stray: {
        root,
        path: WORKFLOW,
        diff: {
          shown: 'text',
          text: `--- a/${WORKFLOW}\n+++ b/${WORKFLOW}\n@@ -1 +1 @@\n-on: push\n+on: pull_request`,
          cut: false,
          lines: 5,
          isNew: false,
        },
      },
    }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl('&kind=flag'));
  await rowsOf(page).filter({ hasText: title }).click();
  await expect(page.getByLabel('Diff')).toContainText('+on: pull_request');
  // The option's shortcut digit leads its accessible name, so the label is matched anywhere in it.
  await page.getByRole('radio', { name: /Put It Back/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(rowsOf(page).filter({ hasText: title })).toHaveCount(0);
  // The card closes before the restore ends, and git can leave the path absent while it writes it back.
  await expect
    .poll(() => {
      try {
        return readFileSync(file, 'utf8');
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      }
    })
    .toBe('on: push\n');
});

const OOM_PROJECT = 'e2e-out-of-moves';
const OOM_REPO = join(E2E_DIR, 'out-of-moves-repo');
const OOM_BRANCH = '10db/out-of-moves-e2e';
const OOM_BATCH = 'Greet the e2e';
const OOM_TASK = 'Greet in the e2e';
/** The ship checks' out-of-moves card is told by its kind, not its title, which says only what is failing. */
const OOM_TITLE = /\. (?:Keep trying|Try a fix)\?$/;
/** The fix task 10db files for the gate; `script-book.json` holds its sessions under this title. */
const OOM_FIX = `Fix the gate: 1 test fails in test · ${OOM_BATCH}`;

const Batches = z.array(z.looseObject({ id: z.string(), title: z.string(), state: z.string() }));
const TaskRows = z.array(z.looseObject({ title: z.string(), workstreamId: z.string().optional() }));

/**
 * The out-of-moves project's repository: a gate that always fails one test in vitest's words, and the
 * batch's branch, checked out, whose one commit adds that test's file, so the failure is the batch's own.
 * Answers the commit the branch was cut from.
 */
function createOutOfMovesRepository(): string {
  mkdirSync(OOM_REPO, { recursive: true });
  const globalConfig = join(E2E_DIR, 'out-of-moves-gitconfig');
  writeFileSync(globalConfig, '');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: globalConfig,
  };
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: OOM_REPO, env, encoding: 'utf8' }).trim();
  git('init', '-b', 'main');
  git('config', 'maintenance.auto', 'false');
  git('config', 'gc.auto', '0');
  git('config', 'receive.autogc', 'false');
  git('config', 'user.email', 'e2e@10db.invalid');
  git('config', 'user.name', '10db e2e');
  git('config', 'commit.gpgsign', 'false');
  // The ship reruns a failing test file with `pnpm exec vitest`, which on a runner that has vitest on its
  // PATH writes its cache under `node_modules`; untracked, that would make the checkout dirty before the
  // second ship and raise the dirty-checkout card in place of the out-of-moves one.
  writeFileSync(join(OOM_REPO, '.gitignore'), '.gate/\nnode_modules/\n');
  writeFileSync(
    join(OOM_REPO, 'gate.sh'),
    [
      'mkdir -p .gate',
      "printf '%s\\n' ' FAIL  daemon  src/greeting/hello.test.ts > greets' 'AssertionError: expected 1 to be 2' > .gate/test.log",
      "echo 'FAILED test: pnpm test (log .gate/test.log)'",
      "echo 'GATE FAIL: test — logs in .gate/; test 1s (1s)'",
      'exit 1',
      '',
    ].join('\n'),
  );
  git('add', '.gitignore', 'gate.sh');
  git('commit', '-m', 'Initial commit');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-b', OOM_BRANCH);
  mkdirSync(join(OOM_REPO, 'src/greeting'), { recursive: true });
  writeFileSync(join(OOM_REPO, 'src/greeting/hello.test.ts'), "it('greets', () => {});\n");
  git('add', 'src/greeting/hello.test.ts');
  git('commit', '-m', 'Add the greeting test');
  return base;
}

/**
 * A pull-request project whose batch's task is done, seeded the way a start and a finished run leave it:
 * starting a real batch needs a GitHub origin and a signed-in gh. Each implement step's check passes; only
 * the ship gate fails.
 */
async function seedOutOfMovesProject(request: APIRequestContext): Promise<string> {
  const baseSha = createOutOfMovesRepository();
  const created = await request.post(`${daemonUrl}/projects`, {
    headers: auth,
    data: {
      name: OOM_PROJECT,
      repoPath: OOM_REPO,
      gateCommand: 'sh gate.sh',
      changedCheckCommand: 'true',
      areas: [{ name: 'greeting', globs: ['src/greeting/**'] }],
      handoffPct: 40,
      nudgePct: 50,
      delivery: 'pull_request',
      workspaceMode: 'shared',
    },
  });
  expect(created.ok()).toBe(true);
  const id = z.looseObject({ id: z.string() }).parse(await created.json()).id;
  const task = await request.post(`${daemonUrl}/projects/${id}/tasks`, {
    headers: auth,
    data: { title: OOM_TASK, acceptanceCriteria: ['it greets'], areas: ['greeting'] },
  });
  expect(task.ok()).toBe(true);
  runSeed(
    'seed-worktree-batches',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId: id,
      worktreeRoot: E2E_DIR,
      open: [
        {
          taskId: z.looseObject({ id: z.string() }).parse(await task.json()).id,
          title: OOM_BATCH,
          state: 'DONE',
          worktree: false,
          branch: OOM_BRANCH,
          baseSha,
          repo: 'e2e/out-of-moves',
        },
      ],
      shipped: [],
    }),
  );
  return id;
}

let oomBatchId = '';

const oomBatch = async (request: APIRequestContext) => {
  const response = await request.get(`${daemonUrl}/projects/${oomProjectId}/batches`, {
    headers: auth,
    maxRetries: 2,
  });
  const found = Batches.parse(await response.json()).find((b) => b.title === OOM_BATCH);
  if (!found) throw new Error(`no batch "${OOM_BATCH}"`);
  return found;
};
const oomFixes = async (request: APIRequestContext) => {
  const response = await request.get(`${daemonUrl}/projects/${oomProjectId}/tasks`, {
    headers: auth,
    maxRetries: 2,
  });
  return TaskRows.parse(await response.json()).filter((t) => t.title === OOM_FIX);
};

// The ship gate's out-of-moves flow runs in stages, each a test of its own in this serial file: two fix runs on
// the fake adapter and three gate runs, which the engine does between one stage and the next.
test('a ship gate out of moves: shipping the batch starts the gate', async ({ request }) => {
  oomProjectId = await seedOutOfMovesProject(request);
  ({ id: oomBatchId } = await oomBatch(request));
  // The gate fails in the batch's own test: 10db files a fix task and the batch reopens. The fix runs,
  // the gate fails the same way, and 10db stops with one card.
  const shipped = await request.post(`${daemonUrl}/batches/${oomBatchId}/ship`, { headers: auth });
  expect(shipped.ok()).toBe(true);
});

test('a ship gate out of moves: the fix runs, the gate fails the same way and the batch fails', async ({
  request,
}) => {
  await expect
    .poll(async () => (await oomBatch(request)).state, { timeout: 110_000 })
    .toBe('FAILED');
  expect(await oomFixes(request)).toHaveLength(1);
});

test('a ship gate out of moves waits for 10db before the Inbox, and an agent answers it: More files another fix', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/inbox?project=${oomProjectId}`);
  // A first ship failure has 30 minutes to be settled before it is the builder's: the card is not in Open.
  await expect(rowsOf(page).filter({ hasText: OOM_TITLE })).toHaveCount(0);
  const open = OpenCards.parse(
    await (await request.get(`${daemonUrl}/inbox?state=OPEN`, { headers: auth })).json(),
  );
  const card = open.find((c) => c.projectId === oomProjectId && OOM_TITLE.test(c.title));
  expect(card?.options.map((option) => option.label)).toEqual(
    expect.arrayContaining(['Spend More Attempts', 'Change the Task', 'Drop It']),
  );
  // An agent, which sees the card at once, answers Spend More Attempts: the gate runs again and a second fix task reopens the batch.
  const answered = await request.post(`${daemonUrl}/inbox/${card?.id ?? ''}/answer`, {
    headers: { ...auth, [ANSWERER_HEADER]: Answerer.Agent },
    data: { choice: 'Spend More Attempts', record: null },
  });
  expect(answered.ok()).toBe(true);
  await expect.poll(() => oomFixes(request), { timeout: 60_000 }).toHaveLength(2);
});

test('a ship gate out of moves: the second fix is cancelled and the batch abandoned', async ({
  request,
}) => {
  // The second fix would run and fail the gate again: it is cancelled and the batch abandoned.
  for (const fix of await oomFixes(request)) {
    if (fix.workstreamId !== undefined)
      await request.post(`${daemonUrl}/workstreams/${fix.workstreamId}/cancel`, { headers: auth });
  }
  await expect
    .poll(
      async () =>
        (
          await request.post(`${daemonUrl}/batches/${oomBatchId}/abandon`, { headers: auth })
        ).ok() || (await oomBatch(request)).state === 'ABANDONED',
      { timeout: 30_000 },
    )
    .toBe(true);
});

test('a run that stalled again asks to restart it, restart it with a note or cancel it, and Cancel the Run closes the card', async ({
  page,
}) => {
  const title = 'Greet in the e2e again';
  runSeed(
    'seed-stall-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, title }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl(''));
  const row = rowsOf(page).filter({ hasText: 'A task stalled again after a restart' });
  await row.click();
  // The card opens with its brief; what 10db found folds under Details.
  await page.getByRole('button', { name: 'Details' }).click();
  // The card body is one block of paragraphs, so each line is a substring of it, not an element of its own.
  await expect(
    page.getByRole('region', { name: 'Details' }).getByText('even after 10db restarted it once.'),
  ).toBeVisible();
  await expect(
    page.getByText('This looks like a 10db defect; the report could not be filed here.'),
  ).toBeVisible();
  // Each choice says what it does on itself, with no second list of them above.
  await expect(page.getByRole('radio', { name: /Restart It/ })).toContainText(
    'starts it once more from where it left off',
  );
  await expect(page.getByRole('radio', { name: /Restart With a Note/ })).toContainText(
    'Needs your note.',
  );
  await expect(page.getByTestId('brief-buttons')).toHaveCount(0);
  await page.getByRole('radio', { name: /Cancel the Run/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(row).toHaveCount(0);
});

test('a gate that crashed in two runs is one card with both lines, its first answer is Run Gate Again, and answering closes it', async ({
  page,
}) => {
  runSeed('seed-gate-crash-cause', resolve(E2E_DATA, '10db.sqlite'), JSON.stringify({ projectId }));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl(''));
  const row = rowsOf(page).filter({
    hasText: `${PROJECT_NAME}'s gate keeps crashing: server conn crashed? (2 runs)`,
  });
  await expect(row).toHaveCount(1);
  await row.click();
  await page.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByText('"Greet in the e2e": server conn crashed?')).toBeVisible();
  await expect(page.getByText('"Wave in the e2e": server conn crashed?')).toBeVisible();
  // The recommended answer is the first button. Scoped to the card's answers: the Open and Done filter
  // above the list is a radio group too, and Mantine puts the group's aria-label on its wrapper.
  const answers = page
    .getByRole('radiogroup')
    .filter({ has: page.getByRole('radio', { name: /Run Gate Again/ }) });
  const first = answers.getByRole('radio').first();
  await expect(first).toHaveAccessibleName(/Run Gate Again/);
  await first.click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(row).toHaveCount(0);
});

test('a held run asks to go on, the Board shows it waiting with no Start, and Run the Skipped Calls puts it back in progress', async ({
  page,
}) => {
  const title = 'Held on a blocked call';
  const dependentTitle = 'Waits behind the held call';
  runSeed(
    'seed-held-run',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, title, dependentTitle }),
  );
  // The Board shows the remembered project, else the first by name; other specs in the shard add projects.
  await selectProject(page, projectId);
  await page.goto('/board');
  await expect(
    page.getByText('Waiting on your answer to "A task stopped and is waiting on you').first(),
  ).toBeVisible();
  // The task behind it waits on the same one card and raises no Stuck card of its own.
  await expect(page.getByText('which waits on your answer').first()).toBeVisible();
  // Its drawer opens on the question itself, with its answers, not on a gray Held.
  await page.getByText(title, { exact: true }).first().click();
  const drawer = page.getByRole('dialog', { name: 'Task' });
  await expect(drawer.getByText('Needs you', { exact: true })).toBeVisible();
  await expect(drawer.getByRole('radio', { name: /Run the Skipped Calls/ })).toBeVisible();
  await page.keyboard.press('Escape');
  // Its card is the only way on: the task's menu offers no Start.
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Start', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto(inboxUrl(''));
  const row = rowsOf(page)
    .filter({ hasText: 'A task stopped and is waiting on you' })
    .filter({ hasText: title });
  await row.click();
  await page.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByText('curl -s https://example.com')).toBeVisible();
  await page.getByRole('radio', { name: /Run the Skipped Calls/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(row).toHaveCount(0);

  await page.goto('/board');
  await expect(
    page.getByText('Waiting on your answer to "A task stopped and is waiting on you'),
  ).toHaveCount(0);
  await expect(page.getByText('which waits on your answer to')).toHaveCount(0);
  // The run left HELD and went back to work; the engine has no script for it, so it may already have
  // failed by the time the Board is read, which is why this reads the run and not its column.
  await expect
    .poll(async () => {
      const runs = z.array(z.looseObject({ taskTitle: z.string(), state: z.string() }));
      const states = await Promise.all(
        ['true', 'false'].map(async (active) =>
          runs.parse(
            await (
              await page.request.get(`${daemonUrl}/workstreams?active=${active}`, { headers: auth })
            ).json(),
          ),
        ),
      );
      return states.flat().find((run) => run.taskTitle === title)?.state ?? 'MISSING';
    })
    .not.toMatch(/^(HELD|MISSING)$/);
});

let endedProject = '';
const endedRuns = z.array(
  z.looseObject({ id: z.string(), taskTitle: z.string(), state: z.string() }),
);
const endedCreate = async (
  request: APIRequestContext,
  title: string,
  extra: Record<string, unknown>,
): Promise<string> => {
  const made = await request.post(`${daemonUrl}/projects/${endedProject}/tasks`, {
    headers: auth,
    data: { title, acceptanceCriteria: [`${title} is done`], areas: ['repo'], ...extra },
  });
  expect(made.ok()).toBe(true);
  return z.looseObject({ id: z.string() }).parse(await made.json()).id;
};
const endedStart = async (request: APIRequestContext, id: string): Promise<void> => {
  expect((await request.post(`${daemonUrl}/tasks/${id}/start`, { headers: auth })).ok()).toBe(true);
};
const endedRunOf = async (request: APIRequestContext, title: string, active: boolean) =>
  endedRuns
    .parse(
      await (
        await request.get(`${daemonUrl}/workstreams?active=${String(active)}`, {
          headers: auth,
          maxRetries: 2,
        })
      ).json(),
    )
    .find((run) => run.taskTitle === title);
const endedOpenCards = async (request: APIRequestContext) => {
  const response = await request.get(`${daemonUrl}/inbox?state=OPEN`, {
    headers: auth,
    maxRetries: 2,
  });
  return OpenCards.parse(await response.json()).filter((card) => card.projectId === endedProject);
};

// A cancelled prerequisite's flow runs in stages, each a test of its own in this serial file.
test('a cancelled prerequisite: the task waiting on it starts, and the prerequisite is cancelled', async ({
  request,
}) => {
  endedProject = await createProject(request, 'e2e-ended-prerequisite');
  const prerequisite = await endedCreate(request, 'Hold the cancelled prerequisite', {});
  await endedCreate(request, 'Use the cancelled prerequisite', {
    rigor: 'light',
    dependsOn: [prerequisite],
  }).then((id) => endedStart(request, id));
  await endedStart(request, prerequisite);
  await expect
    .poll(async () => (await endedRunOf(request, 'Hold the cancelled prerequisite', true))?.id)
    .toBeTruthy();
  const held = await endedRunOf(request, 'Hold the cancelled prerequisite', true);
  const cancelled = await request.post(`${daemonUrl}/workstreams/${held?.id ?? ''}/cancel`, {
    headers: auth,
  });
  expect(cancelled.ok()).toBe(true);
});

test('a cancelled prerequisite puts its waiting task on one card, and Drop Dependency answers it', async ({
  request,
}) => {
  // The pass runs on the cancel: one card, not a Stuck card for the waiting task. Its title names no task;
  // its source line names the one that was cancelled.
  let card: z.infer<typeof OpenCards>[number] | undefined;
  await expect
    .poll(
      async () => {
        card = (await endedOpenCards(request)).find(
          (c) => c.title === '1 task is waiting on a task that was cancelled',
        );
        return card?.work?.title;
      },
      { timeout: 15_000 },
    )
    .toBe('Hold the cancelled prerequisite');
  expect(
    (await endedOpenCards(request)).filter((c) => /stuck|taking too long/.test(c.title)),
  ).toEqual([]);
  expect(card?.options.map((o) => o.label)).toEqual([
    'Retry Dependency',
    'Drop Dependency',
    'Cancel Waiting Tasks',
  ]);

  const answered = await request.post(`${daemonUrl}/inbox/${card?.id ?? ''}/answer`, {
    headers: auth,
    data: { choice: 'Drop Dependency', record: null },
  });
  expect(answered.ok()).toBe(true);
  await expect
    .poll(async () => (await endedOpenCards(request)).some((c) => c.id === card?.id), {
      timeout: 15_000,
    })
    .toBe(false);
});

test('a cancelled prerequisite: with the dependency dropped, the waiting task goes on to done', async ({
  request,
}) => {
  await expect
    .poll(async () => (await endedRunOf(request, 'Use the cancelled prerequisite', false))?.state, {
      timeout: 100_000,
    })
    .toBe('DONE');
});

test("a status is in Activity, not in Open, and it is not the builder's", async ({
  page,
  request,
}) => {
  const title = 'Greet in the e2e, waiting for a lane';
  const failedTask = 'Greet in the e2e, stopped by an error';
  runSeed(
    'seed-status-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, title, failedTask }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl(''));
  await expect(page.getByRole('radio', { name: /^Decisions/ })).toBeChecked();
  // The card's title says what is stuck, not which task; the status has no question until it asks.
  const stuck = 'A task is stuck';
  // A task whose session stopped with an error, in no batch, has nothing to answer: a status too.
  const errored = "A task's session stopped with an error";
  // Only the two seeded tasks: the held run above fails in its own time, and its card is the builder's.
  await expect(rowsOf(page).filter({ hasText: title })).toHaveCount(0);
  await expect(rowsOf(page).filter({ hasText: failedTask })).toHaveCount(0);
  // The list the badge counts: the card list's own OPEN holds statuses too.
  const open = OpenPage.parse(
    await (
      await request.get(`${daemonUrl}/inbox/page?state=open&pageSize=100&project=${projectId}`, {
        headers: auth,
        maxRetries: 2,
      })
    ).json(),
  );
  expect(open.items.filter((c) => [title, failedTask].includes(c.work?.title ?? ''))).toEqual([]);
  await page.goto(`/factory?project=${projectId}`);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const activity = page.getByRole('dialog', { name: 'Activity' });
  await expect(activity.getByRole('button', { name: new RegExp(stuck) })).toBeVisible();
  // The seeded one, by its body: a run of this spec whose session fails says the same in its own row.
  await expect(
    activity
      .getByRole('button', { name: new RegExp(errored) })
      .filter({ hasText: 'The session stopped with an error' }),
  ).toBeVisible();
});

const YourWatchpoints = z.array(z.looseObject({ key: z.string(), loudness: z.string() }));
const HELD_TASK = 'Greet in the held e2e';
const HELD_PR = 'https://github.com/e2e/held/pull/1';

test('a watchpoint set to Hold in Settings raises a held Look card that offers Merge, and Merge closes it', async ({
  page,
  request,
}) => {
  const readYours = async () =>
    YourWatchpoints.parse(
      await (
        await request.get(`${daemonUrl}/settings/watchpoints`, { headers: auth, maxRetries: 2 })
      ).json(),
    );
  const yoursBefore = await readYours();
  const loudnessOf = async (): Promise<string | undefined> =>
    (await readYours()).find((w) => w.key === 'migrations')?.loudness;
  try {
    // Settings offers Hold, and the list keeps it.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/settings/all-watchpoints');
    await page
      .getByRole('radiogroup', { name: 'When Migrations matches' })
      .getByRole('radio', { name: 'Hold' })
      .click();
    await expect.poll(loudnessOf).toBe('hold');

    // The card a run's reading raises for a held pull request, written for a task of this project.
    const task = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      data: { title: HELD_TASK, acceptanceCriteria: ['it greets'], areas: ['greeting'] },
    });
    expect(task.ok()).toBe(true);
    runSeed(
      'seed-held-look-card',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        taskId: z.looseObject({ id: z.string() }).parse(await task.json()).id,
        batchTitle: 'Greet in the held e2e batch',
        prUrl: HELD_PR,
        watchpoint: { key: 'migrations', label: 'Migrations' },
      }),
    );
    await page.goto(inboxUrl(''));
    // The title says what the change touches; the row's second line names the task.
    const row = rowsOf(page)
      .filter({ hasText: /A change touches .Migrations.\. Let it merge\?/ })
      .filter({ hasText: HELD_TASK });
    await row.click();
    // A held card names the pull request, and answers Merge or Send Back.
    await expect(page.getByRole('link', { name: 'Open the Pull Request' })).toHaveAttribute(
      'href',
      HELD_PR,
    );
    await expect(page.getByRole('button', { name: 'Looks Right' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send Back' })).toBeVisible();
    await page.getByRole('button', { name: /^Merge/ }).click();
    await expect(row).toHaveCount(0);

    // A decision says in Settings why it can't be replayed. One that can be asks the daemon, which sends nothing
    // with the judge off and says so.
    await page.goto('/settings/decisions');
    await page.getByRole('button', { name: 'Watchpoint Question' }).click();
    const question = page.getByRole('dialog', { name: 'Watchpoint Question' });
    await expect(
      question.getByText('No score: 10db records nothing after this decision'),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question).toBeHidden();
    await page.getByRole('button', { name: 'Who a Question Goes To' }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Who a Question Goes To' })
        .getByText('10db was started with TENDB_JUDGE=off, so nothing is sent.'),
    ).toBeVisible();
  } finally {
    // Later specs run under the builder's list, so it goes back to how it was.
    const restored = await request.put(`${daemonUrl}/settings/watchpoints`, {
      headers: auth,
      data: yoursBefore,
    });
    expect(restored.ok()).toBe(true);
  }
});

test('a stop skipping card says what each command does and what to press, and Save Answers closes it', async ({
  page,
}) => {
  runSeed(
    'seed-precedent-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      kinds: [
        {
          programKey: 'make test-frontend-e2e',
          calls: ['one', 'two', 'three'].map((n) => `make test-frontend-e2e SPEC=${n}`),
          skipped: true,
        },
        {
          programKey: 'docker cp',
          calls: ['a', 'b', 'c'].map((n) => `docker cp ./${n}.sql dev-db-1:/tmp/${n}.sql`),
          skipped: false,
        },
      ],
    }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl(''));
  const row = rowsOf(page).filter({
    hasText: `Stop skipping 2 kinds of command in ${PROJECT_NAME}?`,
  });
  await row.click();
  const main = page.getByRole('main');
  await expect(main.getByText('Allowing a kind never lets a call cross a hard limit')).toHaveCount(
    1,
  );
  await expect(
    main.getByText("Runs the project's browser tests in your project folder."),
  ).toBeVisible();
  await expect(
    main.getByText("Copies files into running Docker containers, such as your shared dev stack's."),
  ).toBeVisible();
  await expect(main.getByText("Nothing is being skipped today, so this isn't")).toHaveCount(1);
  // Each kind starts on the answer 10db recommends for it: the seeded runs ran in the project folder, not a copy.
  const answerFor = (key: string) =>
    main.getByRole('radiogroup', {
      name: `Answer for \`${key}\` with arguments like the examples`,
    });
  await expect(
    answerFor('make test-frontend-e2e').getByRole('radio', { name: 'Keep Skipping' }),
  ).toBeChecked();
  await expect(answerFor('docker cp').getByRole('radio', { name: 'Keep Skipping' })).toBeChecked();
  await page.getByRole('button', { name: 'Save Answers' }).click();
  await expect(row).toHaveCount(0);
});

test('with Answer From Records on, a repeat question lands in Resolved naming the decision, and the builder withdraws it', async ({
  page,
  request,
}) => {
  const question = {
    projectId,
    title: 'Greet formally?',
    body: 'Seeded for the repeat check.',
    options: [
      { label: 'Yes', description: '' },
      { label: 'No', description: '' },
    ],
  };
  const ask = (repeated: boolean): void => {
    runSeed(
      'seed-question-card',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({ ...question, repeated }),
    );
  };
  await page.setViewportSize({ width: 1280, height: 900 });
  await selectProject(page, projectId);
  try {
    // Off by default, and turned on where the project's other settings are.
    await page.goto('/settings/general');
    const setting = page.getByRole('switch', { name: 'Answer From Records' });
    await expect(setting).not.toBeChecked();
    // Toggled from the keyboard: the sticky Unsaved bar can sit over the switch.
    await setting.focus();
    await setting.press('Space');
    await expect(setting).toBeChecked();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    ask(false);
    const open = OpenCards.parse(
      await (await request.get(`${daemonUrl}/inbox?state=OPEN`, { headers: auth })).json(),
    );
    const first = open.find(
      (card) => card.projectId === projectId && card.title === question.title,
    );
    const answered = await request.post(`${daemonUrl}/inbox/${first?.id ?? ''}/answer`, {
      headers: { ...auth, [ANSWERER_HEADER]: Answerer.Builder },
      data: { choice: 'Yes' },
    });
    expect(answered.ok()).toBe(true);
    ask(true);

    await page.goto(inboxUrl('&state=resolved'));
    const rows = rowsOf(page).filter({ hasText: question.title });
    await expect(rows).toHaveCount(2);
    // Newest first: the repeat is above the card the builder answered.
    await rows.first().click();
    await expect(
      page.getByText(/^Resolved by 10db: answered "Yes" from your decision of /),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Withdraw This Answer' }).click();
    await expect(page.getByText('Withdrawn. 10db will ask next time.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Withdraw This Answer' })).toHaveCount(0);

    await page.goto(`/factory?project=${projectId}&view=metrics`);
    // Today's row leads the table, and its From records cell counts the repeat.
    const touch = page.getByRole('table', { name: 'How often a person was needed' });
    // Reading the headers does not wait, so wait for the table to load before finding the column.
    await expect(touch.getByRole('columnheader', { name: 'From records' })).toBeVisible();
    const column = (await touch.getByRole('columnheader').allInnerTexts()).findIndex(
      (name) => name.trim().toLowerCase() === 'from records',
    );
    await expect(touch.locator('tbody tr').first().locator('td').nth(column)).toHaveText('1');
  } finally {
    // Later tests expect every question to be asked.
    const off = await request.patch(`${daemonUrl}/projects/${projectId}`, {
      headers: auth,
      data: { answerFromRecords: false },
    });
    expect(off.ok()).toBe(true);
  }
});

const Notices = z.looseObject({
  rows: z.array(z.looseObject({ line: z.string(), body: z.string() })),
});

const Records = z.looseObject({
  items: z.array(z.looseObject({ id: z.string(), topicKey: z.string(), statement: z.string() })),
});

test('principles that differ from agent-os are told once in Activity, with no card', async ({
  page,
  request,
}) => {
  // A folder like the builder's agent-os, with made-up principles; 10db only reads it.
  const folder = join(E2E_DIR, 'agent-os-inbox');
  const differs = 'e2e.name-the-evidence';
  const missing = 'e2e.like-with-like';
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'principles.md'),
    [
      '# Principles',
      '',
      `1. **Name the evidence.** Keep its date. *Knowledge:* \`${differs}\`.`,
      `2. **Compare like with like.** *Knowledge:* \`${missing}\`.`,
      '',
    ].join('\n'),
  );
  const recorded = await request.post(`${daemonUrl}/projects/${projectId}/principles`, {
    headers: auth,
    data: { scope: 'you', topicKey: differs, statement: 'Name the evidence.', kind: 'policy' },
  });
  expect(recorded.ok()).toBe(true);
  const records = async () => {
    const listed = await request.get(
      `${daemonUrl}/projects/${projectId}/knowledge?kind=principle&scope=you&pageSize=100`,
      { headers: auth, maxRetries: 2 },
    );
    return Records.parse(await listed.json()).items.filter((r) =>
      [differs, missing].includes(r.topicKey),
    );
  };

  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/settings/agent-skill');
    const field = page.getByRole('textbox', { name: 'Agent OS Folder' });
    await field.fill(join(E2E_DIR, 'no-agent-os'));
    await field.press('Enter');
    await expect(page.getByText("agent-os wasn't found")).toBeVisible();
    await field.fill(folder);
    await field.press('Enter');
    await expect(page.getByText('Found 2 principles')).toBeVisible();

    // Nothing waits on the builder, so the difference is one line in Activity and no Inbox card.
    const title = 'agent-os and Knowledge differ on 2 principles';
    const told = async (): Promise<string[]> => {
      const activity = await request.get(`${daemonUrl}/activity/page`, {
        headers: auth,
        maxRetries: 2,
      });
      return Notices.parse(await activity.json())
        .rows.filter((row) => row.line === title)
        .map((row) => row.body);
    };
    await expect.poll(told, { timeout: 30_000 }).toHaveLength(1);
    expect((await told())[0]).toContain('10db: no record');
    const open = await request.get(`${daemonUrl}/inbox?state=OPEN`, {
      headers: auth,
      maxRetries: 2,
    });
    expect(OpenCards.parse(await open.json()).filter((c) => c.title === title)).toHaveLength(0);

    // 10db changed nothing in Knowledge; the builder's words are taken only when they say so.
    expect((await records()).map((r) => r.statement)).toEqual(['Name the evidence.']);
    for (const [topicKey, statement] of [
      [differs, 'Name the evidence. Keep its date.'],
      [missing, 'Compare like with like.'],
    ] as const) {
      const applied = await request.post(`${daemonUrl}/agent-os/apply`, {
        headers: auth,
        data: { topicKey, statement },
      });
      expect(applied.ok()).toBe(true);
    }
    expect((await records()).map((r) => r.statement).sort()).toEqual([
      'Compare like with like.',
      'Name the evidence. Keep its date.',
    ]);
  } finally {
    // Back to the run's empty folder, and no All Projects rule left for a later spec.
    await request.put(`${daemonUrl}/settings/agent-os`, { headers: auth, data: { folder: null } });
    for (const record of await records()) {
      await request.post(`${daemonUrl}/principles/${record.id}/retire`, {
        headers: auth,
        data: { reason: 'The e2e flow is over.' },
      });
    }
  }
});
