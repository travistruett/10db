import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  chromium,
  expect,
  type APIRequestContext,
  type Browser,
  type Page,
} from '@playwright/test';
import { AccountKind, ANSWERER_HEADER, Answerer, ToolName } from '@10db/contracts';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { E2E_DATA, E2E_DIR, E2E_TOKEN } from './paths';
import { openNewPlan } from './new-plan-session';
import { test } from './routed-test';
import { auth, createProject } from './shape-project';
import { selectProject } from './select-project';
import { fakeTauriShell, type TauriCall } from './tauri-window';
import { freeLoopbackPort, startTlsStandIn, type TlsStandIn } from './tls-standin';

// Core flow 3: the builder answers Inbox cards from the keyboard. The questions are written into the
// idle daemon's database, into a project of their own, and answered again when the spec ends so no
// later spec reads them. The last test answers a card from a phone paired through the share listener: a
// stand-in for `tailscale serve` (tls-standin.ts) and a fake Tailscale CLI (fake-tailscale.mjs) stand between
// the phone's Chromium and the daemon.

const PROJECT_NAME = 'e2e-inbox';

const OpenCards = z.array(
  z.looseObject({
    id: z.string(),
    projectId: z.string(),
    title: z.string(),
    options: z.array(z.looseObject({ label: z.string() })),
  }),
);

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

/** The accounts the laptop's window signs in and adds on its host, by label; no other spec uses these. */
const REMOTE_ACCOUNTS = {
  claude: 'Laptop Claude',
  codex: 'Laptop ChatGPT',
  keyed: 'Laptop Key',
} as const;

/** Adds a login account on the host and returns its id. */
async function createAccount(
  request: APIRequestContext,
  kind: AccountKind,
  label: string,
): Promise<string> {
  const made = await request.post(`${daemonUrl}/accounts`, {
    headers: auth,
    data: { kind, label },
  });
  expect(made.ok()).toBe(true);
  return z.object({ account: z.object({ id: z.string() }) }).parse(await made.json()).account.id;
}

/** Ends any sign-in the laptop's accounts hold and archives them, since later specs count accounts. */
async function archiveRemoteAccounts(request: APIRequestContext): Promise<void> {
  const labels: readonly string[] = Object.values(REMOTE_ACCOUNTS);
  const listed = z
    .array(z.looseObject({ id: z.string(), label: z.string(), archived: z.boolean() }))
    .parse(
      await (await request.get(`${daemonUrl}/accounts`, { headers: auth, maxRetries: 2 })).json(),
    );
  for (const account of listed.filter((a) => labels.includes(a.label) && !a.archived)) {
    // Does nothing when no sign-in waits, the usual case here.
    await request.delete(`${daemonUrl}/accounts/${account.id}/connect`, { headers: auth });
    await request.post(`${daemonUrl}/accounts/${account.id}/archive`, { headers: auth });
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
  try {
    await resolveOwnCards(request);
  } finally {
    await stopSharing(request);
  }
});

test('answering a question with a digit and Enter selects the next row and lowers the badge, which counts a row once', async ({
  page,
  request,
}) => {
  for (const title of ['Keep the cache?', 'Retry the sync?', 'Show the banner?']) {
    execFileSync(
      'pnpm',
      [
        'exec',
        'tsx',
        'scripts/seed-question-card.ts',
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
      ],
      { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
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
  // Open holds the builder's cards, and each says which of the seven things it is.
  await expect(page.getByTestId('card-owns')).toContainText('Yours: Product and Taste');
  await page.keyboard.press('1');
  await page.keyboard.press('Enter');
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(rowsOf(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(rowsOf(page).first()).toContainText('Retry the sync?');
  await expect.poll(count).toBe(before - 1);

  // Three identical flags are one row, and one in the daemon's total and the badge.
  const totalBefore = await openTotal(request);
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-inbox-cards.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({ projectId, count: 3, state: 'open', grouped: 1 }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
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

test('questions a run already went ahead on share one row that no badge counts, and each is answered from it', async ({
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
    execFileSync(
      'pnpm',
      [
        'exec',
        'tsx',
        'scripts/seed-assumed-question.ts',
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
      ],
      { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
    );
  }

  // Three assumed questions are one row that names the count, and neither the daemon's total nor the badge moves.
  await page.goto(inboxUrl(''));
  const assumed = rowsOf(page).filter({ hasText: '10db went ahead on 3 questions' });
  await expect(assumed).toHaveCount(1);
  expect(await openTotal(request)).toBe(totalBefore);
  expect(await count()).toBe(before);

  // Opening it lists each question with its answers, starting on the option the run took.
  await assumed.click();
  const questions = page.getByText(/Assumed e2e: which notice period/);
  await expect(questions).toHaveCount(3);
  await expect(page.getByRole('radio', { name: /Keep: Thirty days/ })).toHaveCount(3);
  await expect(page.getByRole('radio', { name: /Sixty days/ })).toHaveCount(3);

  // Answering one takes it out of the row, which keeps the others.
  await page.getByRole('button', { name: 'Send Answer' }).first().click();
  await expect(questions).toHaveCount(2);
  await expect(rowsOf(page).filter({ hasText: '10db went ahead on 2 questions' })).toHaveCount(1);

  // The rest are answered so no later test reads them.
  await page.getByRole('button', { name: 'Send Answer' }).first().click();
  await expect(questions).toHaveCount(1);
  await page.getByRole('button', { name: 'Send Answer' }).first().click();
  await expect(questions).toHaveCount(0);
  await expect(rowsOf(page).filter({ hasText: /10db went ahead/ })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a product call reads as the builder’s call, and an unproven out of moves card names its attempts', async ({
  page,
}) => {
  const title = 'Your call: Greet by name';
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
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
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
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
  await expect(page.getByTestId('card-owns')).toContainText('Yours: Product and Taste');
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
  // Keep Trying (Spend More Attempts), Change the Task and Give Up (Drop It). Only the builder answers it.
  const unproven =
    'Landed, but "The greeting names the user" on Greet by name is unproven after 3 attempts';
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        title: unproven,
        body: 'Seeded for the unproven check.',
        unproven: { criteria: ['The greeting names the user'], attempts: 3 },
      }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  await page.goto(inboxUrl(''));
  const unprovenRow = rowsOf(page).filter({ hasText: unproven });
  await unprovenRow.click();
  await expect(page.getByTestId('card-owns')).toContainText('Yours: Out of Moves');
  await page.getByRole('button', { name: 'Details' }).click();
  // The list row previews the body too, so the line is read inside the Details region.
  await expect(
    page
      .getByRole('region', { name: 'Details' })
      .getByText('they are still unproven after 3 attempts'),
  ).toBeVisible();
  await expect(page.getByRole('radio', { name: /Keep Trying/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Change the Task/ })).toBeVisible();
  await page.getByRole('radio', { name: /Give Up/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(unprovenRow).toHaveCount(0);
});

test('a builder card opens with its four lines and plain buttons, on the desktop and a phone', async ({
  page,
}) => {
  const title = "10db couldn't confirm this is done: Say hello";
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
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
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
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
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        title: 'Allow Read?',
        body: folder,
        options: [
          { label: 'allow_once', description: 'Allow this call once' },
          { label: 'deny', description: 'Deny; your note is passed to the agent' },
        ],
        permission: { toolName: 'Read', summary: folder },
        brief: {
          happened: 'The session asked to read a folder outside what it may read without asking.',
          yours: 'Only you can open it.',
          did: ['Held the call: it has not run.'],
          ifLeft: 'The task pauses with this card open.',
        },
      }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  for (const size of [
    { width: 1280, height: 900, pick: true },
    { width: 390, height: 844, pick: false },
  ]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(inboxUrl('&kind=permission'));
    if (size.pick) await rowsOf(page).filter({ hasText: 'Allow Read?' }).click();
    await expect(page.getByTestId('brief-happened')).toContainText('asked to read a folder');
    await expect(page.getByTestId('brief-if-left')).toContainText('The task pauses');
    await expect(page.locator('pre').filter({ hasText: folder })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Details', exact: true })).toHaveCount(0);
  }
});

test('an agent answers an acceptance card for the builder only once they let it in Settings', async ({
  page,
  request,
}) => {
  const title = "10db couldn't confirm this is done: Wave goodbye";
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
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
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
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
  const title = 'A task edited your CI workflows';
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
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
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl('&kind=flag'));
  await rowsOf(page).filter({ hasText: title }).click();
  await expect(page.getByLabel('Diff')).toContainText('+on: pull_request');
  // The option's shortcut digit leads its accessible name, so the label is matched anywhere in it.
  await page.getByRole('radio', { name: /Revert/ }).click();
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
const OOM_CARD = `Out of moves: 1 test fails in test · ${OOM_BATCH}`;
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
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-worktree-batches.ts',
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
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  return id;
}

test('a ship gate out of moves asks Keep Trying, Change the Task or Give Up, and More files another fix', async ({
  page,
  request,
}) => {
  // Two fix runs on the fake adapter and three gate runs.
  test.setTimeout(240_000);
  oomProjectId = await seedOutOfMovesProject(request);
  const batch = async () => {
    const response = await request.get(`${daemonUrl}/projects/${oomProjectId}/batches`, {
      headers: auth,
      maxRetries: 2,
    });
    const found = Batches.parse(await response.json()).find((b) => b.title === OOM_BATCH);
    if (!found) throw new Error(`no batch "${OOM_BATCH}"`);
    return found;
  };
  const fixes = async () => {
    const response = await request.get(`${daemonUrl}/projects/${oomProjectId}/tasks`, {
      headers: auth,
      maxRetries: 2,
    });
    return TaskRows.parse(await response.json()).filter((t) => t.title === OOM_FIX);
  };
  const { id: batchId } = await batch();
  // The gate fails in the batch's own test: 10db files a fix task and the batch reopens. The fix runs,
  // the gate fails the same way, and 10db stops with one card.
  const shipped = await request.post(`${daemonUrl}/batches/${batchId}/ship`, { headers: auth });
  expect(shipped.ok()).toBe(true);
  await expect.poll(async () => (await batch()).state, { timeout: 180_000 }).toBe('FAILED');
  expect(await fixes()).toHaveLength(1);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/inbox?project=${oomProjectId}`);
  const row = rowsOf(page).filter({ hasText: OOM_CARD });
  await row.click();
  // Exact: the card body repeats this line and adds the gate's note that the project has no origin to fetch.
  await expect(
    page.getByText('The same tests failed again after the fix.', { exact: true }),
  ).toBeVisible();
  // The answers are the card's options, drawn as radios (each name starts with its key hint), sent by Send Answer.
  await expect(page.getByRole('radio', { name: /Change the Task/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Give Up/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Give Up', exact: true })).toHaveCount(0);
  await page.getByRole('radio', { name: /Keep Trying/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  // The gate runs again and fails as before; with more allowed, a second fix task reopens the batch.
  await expect.poll(fixes, { timeout: 60_000 }).toHaveLength(2);

  // The second fix would run and fail the gate again: it is cancelled and the batch abandoned.
  for (const fix of await fixes()) {
    if (fix.workstreamId !== undefined)
      await request.post(`${daemonUrl}/workstreams/${fix.workstreamId}/cancel`, { headers: auth });
  }
  await expect
    .poll(
      async () =>
        (await request.post(`${daemonUrl}/batches/${batchId}/abandon`, { headers: auth })).ok() ||
        (await batch()).state === 'ABANDONED',
      { timeout: 30_000 },
    )
    .toBe(true);
});

test('a run that stalled again asks Keep Trying, Change the Task or Give Up, and Give Up closes the card', async ({
  page,
}) => {
  const title = 'Greet in the e2e again';
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-stall-card.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({ projectId, title }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl(''));
  const row = rowsOf(page).filter({ hasText: `Out of moves: ${title} stalled again` });
  await row.click();
  // The card opens with its brief; what 10db found folds under Details.
  await page.getByRole('button', { name: 'Details' }).click();
  // The card body is one block of paragraphs, so each line is a substring of it, not an element of its own.
  await expect(
    page.getByText('10db restarted it once from its handoff, and it stalled again.'),
  ).toBeVisible();
  await expect(
    page.getByText('This looks like a 10db defect; the report could not be filed here.'),
  ).toBeVisible();
  // Each choice says what it does on itself, with no second list of them above.
  await expect(page.getByRole('radio', { name: /Keep Trying/ })).toContainText(
    'starts it once more from its handoff',
  );
  await expect(page.getByRole('radio', { name: /Change the Task/ })).toContainText(
    'Needs your note.',
  );
  await expect(page.getByTestId('brief-buttons')).toHaveCount(0);
  await page.getByRole('radio', { name: /Give Up/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(row).toHaveCount(0);
});

test('a gate that crashed in two runs is one card with both lines, its first answer is Run Gate Again, and answering closes it', async ({
  page,
}) => {
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-gate-crash-cause.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({ projectId }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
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

test('a held run asks to go on, the Board shows it waiting with no Start, and Run These Now puts it back in progress', async ({
  page,
}) => {
  const title = 'Held on a blocked call';
  const dependentTitle = 'Waits behind the held call';
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-held-run.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({ projectId, title, dependentTitle }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  // The Board shows the remembered project, else the first by name; other specs in the shard add projects.
  await selectProject(page, projectId);
  await page.goto('/board');
  await expect(
    page.getByText('Waiting on your answer to "Needs you to go on').first(),
  ).toBeVisible();
  // The task behind it waits on the same one card and raises no Stuck card of its own.
  await expect(
    page.getByText(`which waits on your answer to "Needs you to go on: ${title}"`).first(),
  ).toBeVisible();
  // Its drawer reads Waits on You, not a gray Held.
  await page.getByText(title, { exact: true }).first().click();
  await expect(page.getByText('Waits on You', { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  // Its card is the only way on: the task's menu offers no Start.
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Start', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto(inboxUrl(''));
  const row = rowsOf(page).filter({ hasText: `Needs you to go on: ${title}` });
  await row.click();
  await page.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByText('curl -s https://example.com')).toBeVisible();
  await page.getByRole('radio', { name: /Run These Now/ }).click();
  await page.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(row).toHaveCount(0);

  await page.goto('/board');
  await expect(page.getByText('Waiting on your answer to "Needs you to go on')).toHaveCount(0);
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

test('a cancelled prerequisite puts its waiting task on one card, and Drop Dependency lets it go on', async ({
  request,
}) => {
  test.setTimeout(180_000);
  const endedProject = await createProject(request, 'e2e-ended-prerequisite');
  const headers = auth;
  const create = async (title: string, extra: Record<string, unknown>): Promise<string> => {
    const made = await request.post(`${daemonUrl}/projects/${endedProject}/tasks`, {
      headers,
      data: { title, acceptanceCriteria: [`${title} is done`], areas: ['repo'], ...extra },
    });
    expect(made.ok()).toBe(true);
    return z.looseObject({ id: z.string() }).parse(await made.json()).id;
  };
  const start = async (id: string): Promise<void> => {
    expect((await request.post(`${daemonUrl}/tasks/${id}/start`, { headers })).ok()).toBe(true);
  };
  const runs = z.array(z.looseObject({ id: z.string(), taskTitle: z.string(), state: z.string() }));
  const runOf = async (title: string, active: boolean) =>
    runs
      .parse(
        await (
          await request.get(`${daemonUrl}/workstreams?active=${String(active)}`, {
            headers,
            maxRetries: 2,
          })
        ).json(),
      )
      .find((run) => run.taskTitle === title);
  const openCards = async () => {
    const response = await request.get(`${daemonUrl}/inbox?state=OPEN`, { headers, maxRetries: 2 });
    return OpenCards.parse(await response.json()).filter((card) => card.projectId === endedProject);
  };

  const prerequisite = await create('Hold the cancelled prerequisite', {});
  await create('Use the cancelled prerequisite', {
    rigor: 'light',
    dependsOn: [prerequisite],
  }).then(start);
  await start(prerequisite);
  await expect
    .poll(async () => (await runOf('Hold the cancelled prerequisite', true))?.id)
    .toBeTruthy();
  const held = await runOf('Hold the cancelled prerequisite', true);
  const cancelled = await request.post(`${daemonUrl}/workstreams/${held?.id ?? ''}/cancel`, {
    headers,
  });
  expect(cancelled.ok()).toBe(true);

  // The pass runs on the cancel: one card, not a Stuck card for the waiting task.
  let card: z.infer<typeof OpenCards>[number] | undefined;
  await expect
    .poll(
      async () => {
        card = (await openCards()).find((c) =>
          c.title.endsWith('was cancelled; 1 task waits on it'),
        );
        return card?.title;
      },
      { timeout: 15_000 },
    )
    .toContain('Hold the cancelled prerequisite');
  expect((await openCards()).filter((c) => c.title.startsWith('Stuck:'))).toEqual([]);
  expect(card?.options.map((o) => o.label)).toEqual([
    'Retry Dependency',
    'Drop Dependency',
    'Cancel Waiting Tasks',
  ]);

  const answered = await request.post(`${daemonUrl}/inbox/${card?.id ?? ''}/answer`, {
    headers,
    data: { choice: 'Drop Dependency', record: null },
  });
  expect(answered.ok()).toBe(true);
  await expect
    .poll(async () => (await openCards()).some((c) => c.id === card?.id), { timeout: 15_000 })
    .toBe(false);
  await expect
    .poll(async () => (await runOf('Use the cancelled prerequisite', false))?.state, {
      timeout: 120_000,
    })
    .toBe('DONE');
});

test("a status is in Activity, not in Open, and it is not the builder's", async ({
  page,
  request,
}) => {
  const title = 'Greet in the e2e, waiting for a lane';
  const openBefore = await openTotal(request);
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-status-card.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({ projectId, title }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl(''));
  await expect(page.getByRole('radio', { name: /^Open/ })).toBeChecked();
  await expect(rowsOf(page).filter({ hasText: title })).toHaveCount(0);
  const after = await openTotal(request);
  expect(after).toBe(openBefore);
  await page.goto(`/factory?project=${projectId}`);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: 'Activity' }).getByRole('button', { name: new RegExp(title) }),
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
    execFileSync(
      'pnpm',
      [
        'exec',
        'tsx',
        'scripts/seed-held-look-card.ts',
        resolve(E2E_DATA, '10db.sqlite'),
        JSON.stringify({
          projectId,
          taskId: z.looseObject({ id: z.string() }).parse(await task.json()).id,
          batchTitle: 'Greet in the held e2e batch',
          prUrl: HELD_PR,
          watchpoint: { key: 'migrations', label: 'Migrations' },
        }),
      ],
      { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
    );
    await page.goto(inboxUrl(''));
    const row = rowsOf(page).filter({ hasText: `Migrations: ${HELD_TASK}` });
    await row.click();
    // A held card names the pull request and the watchpoint's verdict, and answers Merge or Send Back.
    await expect(page.getByRole('link', { name: 'Open the Pull Request' })).toHaveAttribute(
      'href',
      HELD_PR,
    );
    await expect(page.getByLabel('Verdicts')).toContainText('Migrations');
    await expect(page.getByLabel('Verdicts')).toContainText('Set to Hold');
    await expect(page.getByRole('button', { name: 'Looks Right' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send Back' })).toBeVisible();
    await page.getByRole('button', { name: /^Merge/ }).click();
    await expect(row).toHaveCount(0);

    // Settings › Decisions lists the watchpoint read, and says it is not running where no judge can answer it.
    await page.goto('/settings/decisions');
    await expect(
      page.getByRole('row', { name: /Watchpoint Read/ }).getByText('Not running on this account'),
    ).toBeVisible();

    // A decision nothing is recorded about says why it can't be replayed. One that can be asks the daemon,
    // which sends nothing with the judge off and says so.
    await page.getByRole('button', { name: 'Watchpoint Read' }).click();
    const watchpointRead = page.getByRole('dialog', { name: 'Watchpoint Read' });
    await expect(
      watchpointRead.getByText('No score: 10db records nothing after this decision'),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(watchpointRead).toBeHidden();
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
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-precedent-card.ts',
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
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inboxUrl(''));
  const row = rowsOf(page).filter({
    hasText: `Stop skipping 2 kinds of command in ${PROJECT_NAME}?`,
  });
  await row.click();
  const main = page.getByRole('main');
  await expect(main.getByText('Approve never lets a call cross a hard limit')).toHaveCount(1);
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
    execFileSync(
      'pnpm',
      [
        'exec',
        'tsx',
        'scripts/seed-question-card.ts',
        resolve(E2E_DATA, '10db.sqlite'),
        JSON.stringify({ ...question, repeated }),
      ],
      { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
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

const Shared = z.looseObject({ state: z.string() });

/** Writes one open question card into the project, as a lane's `ask_human` would. */
function seedQuestion(title: string): void {
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        title,
        body: 'Seeded for the phone check.',
        options: [
          { label: 'Yes', description: '' },
          { label: 'No', description: '' },
        ],
      }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
}

const DeviceIds = z.array(z.looseObject({ id: z.string() }));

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

/**
 * Turns sharing off and revokes every device. It runs in afterAll whatever the phone test did, so a failure
 * halfway never leaves the share listener on for the specs after it; it tolerates a reply that isn't what it
 * expects, so the cleanup never hides the failure that came first.
 */
async function stopSharing(request: APIRequestContext): Promise<void> {
  const list = await request.get(`${daemonUrl}/devices`, { headers: auth, maxRetries: 2 });
  const devices = DeviceIds.safeParse(list.ok() ? await list.json().catch(() => null) : null);
  for (const device of devices.success ? devices.data : []) {
    await request.delete(`${daemonUrl}/devices/${device.id}`, { headers: auth });
  }
  await request.put(`${daemonUrl}/sharing`, { headers: auth, data: { enabled: false } });
}

test("a card is answered from a phone paired from the bar's Remote access card", async ({
  page,
  request,
  baseURL,
}, testInfo) => {
  // Measured on a busy Mac: 168 s with the phone, the laptop's window and its host-only answers, and about 25 s
  // more for the screen the window draws; the default 120 s scaled by that.
  test.setTimeout(270_000);
  const fqdn = 'mac.e2e.ts.net';
  const title = 'Ship the phone Inbox?';
  // Left open: the Mac's page shows it once it has loaded, which is when "the answered card is gone" means something.
  const stays = 'Hold the phone card for later?';
  seedQuestion(title);
  seedQuestion(stays);

  let standIn: TlsStandIn | undefined;
  let laptopStandIn: TlsStandIn | undefined;
  let browser: Browser | undefined;
  let laptopBrowser: Browser | undefined;
  try {
    // Sharing on, as the Remote Access page does: the name's certificate asked for, then Share.
    const sharePort = await freeLoopbackPort();
    expect((await request.post(`${daemonUrl}/sharing/certificate`, { headers: auth })).ok()).toBe(
      true,
    );
    const shared = await request.put(`${daemonUrl}/sharing`, {
      headers: auth,
      data: { enabled: true, port: sharePort },
    });
    expect(shared.ok()).toBe(true);
    await expect
      .poll(
        async () =>
          Shared.parse(
            await (
              await request.get(`${daemonUrl}/sharing`, { headers: auth, maxRetries: 2 })
            ).json(),
          ).state,
      )
      .toBe('ready');
    standIn = await startTlsStandIn({ fqdn, sharePort, login: 'e2e@example.com' });
    browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${fqdn} 127.0.0.1`] });

    await page.setViewportSize({ width: 1280, height: 900 });
    await toolsAreInstalled(page);
    // Pairing starts from the bar's Remote access card, which says what a paired phone can do.
    await page.goto(inboxUrl(''));
    await page.getByRole('button', { name: 'Remote access: on' }).click();
    const remoteCard = page.getByRole('group', { name: 'Remote access' });
    await expect(remoteCard.getByText(/answer the Inbox/)).toBeVisible();
    await remoteCard.getByRole('button', { name: /^Pair (a|another) phone$/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Pair a Device' });
    // The pointer moves onto the dialog, as a person's does to read the code: the card closes, the dialog stays.
    await dialog.hover();
    await expect(remoteCard).toBeHidden();
    const label = await dialog.getByLabel(/^Pairing code /).getAttribute('aria-label');
    const code = (label ?? '').replace(/^Pairing code /, '').replace(' ', '');
    expect(code).toMatch(/^[0-9A-Z]{8}$/);

    const phone = await browser.newContext({
      viewport: { width: 412, height: 915 },
      isMobile: true,
      hasTouch: true,
      ignoreHTTPSErrors: true,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      // The test says nothing about the worker, and one would cache the page between steps.
      serviceWorkers: 'block',
    });
    phone.setDefaultTimeout(20_000);
    // The runner traces this context too (`trace: retain-on-failure`), so a failure keeps the phone's trace.
    const mobile = await phone.newPage();
    await mobile.goto(`https://${fqdn}:${String(standIn.port)}/app/pair#code=${code}`);
    await expect(mobile.getByRole('heading', { name: /^Paired with/ })).toBeVisible();
    // Notifications come first once paired; with the worker blocked here, the page says why it can't offer them.
    await expect(mobile.getByText(/This browser can’t show notifications here/)).toBeVisible();
    // The dialog on the Mac says who paired, then closes, and the card lists the phone.
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Remote access: on' }).click();
    await expect(remoteCard.getByLabel('Paired devices')).toBeVisible();
    await page.keyboard.press('Escape');
    const openCards = OpenCards.parse(
      await (
        await request.get(`${daemonUrl}/inbox?state=OPEN`, { headers: auth, maxRetries: 2 })
      ).json(),
    );
    const answeredId = z.string().parse(openCards.find((card) => card.title === title)?.id);
    const currentId = z.string().parse(openCards.find((card) => card.title === stays)?.id);
    const installNotificationStandIn = ({
      answered,
      current,
    }: {
      answered: string;
      current: string;
    }): void => {
      const closed: string[] = [];
      const notifications = [answered, current].map((id) => ({
        tag: id,
        data: { id },
        close: () => closed.push(id),
      }));
      const getNotifications = () =>
        Promise.resolve(notifications.filter((entry) => !closed.includes(entry.tag)));
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: () => Promise.resolve({ getNotifications }),
          register: () => Promise.resolve({ getNotifications }),
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        },
      });
      Object.defineProperty(window, '__tendbNotificationTest', {
        configurable: true,
        value: { closed },
      });
    };
    const notificationIds = { answered: answeredId, current: currentId };
    await phone.addInitScript(installNotificationStandIn, notificationIds);
    await mobile.evaluate(installNotificationStandIn, notificationIds);
    await mobile.getByRole('link', { name: 'Open Inbox' }).click();
    // The row in the list sheet, not the card's own title, which may already be drawn under the sheet.
    await mobile.getByRole('listbox', { name: 'Inbox' }).getByText(title).click();
    await mobile.getByRole('radio', { name: /Yes/ }).click();
    await mobile.getByRole('button', { name: /^Send Answer/ }).click();
    await expect(mobile.getByText(title)).toHaveCount(0);
    await expect
      .poll(
        async () =>
          z.object({ closed: z.array(z.string()) }).parse(
            JSON.parse(
              await mobile.evaluate(() => {
                const value: unknown = Reflect.get(window, '__tendbNotificationTest');
                return JSON.stringify(value);
              }),
            ),
          ).closed,
      )
      .toEqual([answeredId]);
    // An old tap should explain the answer, even with a different question still open.
    const cardUrl = (id: string) => new URL(`/app/inbox/${id}`, mobile.url()).href;
    await mobile.goto(cardUrl(answeredId));
    await expect(mobile.getByText('Already resolved')).toBeVisible();
    await expect(mobile.getByText(title).first()).toBeVisible();
    await expect(mobile.getByRole('button', { name: /^Send Answer/ })).toHaveCount(0);
    await mobile.goto(cardUrl(currentId));
    await expect(mobile.getByText(stays).first()).toBeVisible();
    await expect(mobile.getByRole('button', { name: /^Send Answer/ })).toBeVisible();
    // The Mac sees the same: once its list has loaded (the card left open is in it), the answered card is not.
    await page.goto(inboxUrl('&kind=question'));
    await expect(page.getByText(stays).first()).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);

    // Another Mac's window adds this one as its host, in its own Chromium with the shell's host commands answered
    // from here. It types this Mac's name on 4319, which the resolver rule sends to a stand-in carrying the app's
    // origin, so nothing needs to bind 4319.
    const appOrigin = new URL(baseURL ?? '').origin;
    laptopStandIn = await startTlsStandIn({
      fqdn,
      sharePort,
      login: 'e2e@example.com',
      windowOrigin: appOrigin,
    });
    laptopBrowser = await chromium.launch({
      args: [`--host-resolver-rules=MAP ${fqdn}:4319 127.0.0.1:${String(laptopStandIn.port)}`],
    });
    const laptopContext = await laptopBrowser.newContext({
      baseURL: appOrigin,
      viewport: { width: 1280, height: 900 },
      ignoreHTTPSErrors: true,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    laptopContext.setDefaultTimeout(20_000);
    const laptop = await laptopContext.newPage();
    // Installed before the window loads, so Retry's check below can pause the window's own retries.
    await laptop.clock.install();
    const shell = await fakeTauriShell(laptop, { url: daemonUrl, token: E2E_TOKEN });
    // One daemon plays both Macs: the laptop's own reads under its own name, or Add Host refuses it as this Mac.
    await laptop.route(`${daemonUrl}/sharing`, async (route) => {
      const response = await route.fetch({ maxRetries: 2 });
      const body = z.looseObject({}).parse(await response.json());
      await route.fulfill({ response, json: { ...body, fqdn: 'laptop.e2e.ts.net' } });
    });
    // Every request and socket the window opens, with the load it came from.
    const seen: { readonly url: string; readonly load: number }[] = [];
    let loads = 0;
    laptop.on('framenavigated', (frame) => {
      if (frame === laptop.mainFrame()) loads += 1;
    });
    laptop.on('request', (sent) => seen.push({ url: sent.url(), load: loads }));
    laptop.on('websocket', (socket) => seen.push({ url: socket.url(), load: loads }));
    const hostUrl = `https://${fqdn}:4319`;
    const daemonHost = new URL(daemonUrl).host;
    const onThisMac = (url: string) => new URL(url).host === daemonHost;
    const onHost = (url: string) => new URL(url).host === `${fqdn}:4319`;

    const deviceIds = async () =>
      DeviceIds.parse(
        await (await request.get(`${daemonUrl}/devices`, { headers: auth, maxRetries: 2 })).json(),
      ).map((device) => device.id);
    const devicesBefore = await deviceIds();

    // This Mac makes a code; the window, on its own Mac, opens Add Host in Settings › Host.
    await page.goto('/settings/devices');
    await page.getByRole('button', { name: 'Pair a Device' }).click();
    const pairDialog = page.getByRole('dialog', { name: 'Pair a Device' });
    const hostCode = (
      (await pairDialog.getByLabel(/^Pairing code /).getAttribute('aria-label')) ?? ''
    )
      .replace(/^Pairing code /, '')
      .replace(' ', '');
    expect(hostCode).toMatch(/^[0-9A-Z]{8}$/);
    await laptop.goto('/settings/host');
    await laptop.getByRole('button', { name: 'Add Host' }).click();
    const addHost = laptop.getByRole('dialog', { name: 'Add Host' });
    // A click before the window has counted this Mac's running tasks, or with tasks running, asks first.
    const leaveThisMac = laptop.getByRole('dialog', { name: 'Leave This Mac?' });
    await expect(addHost.or(leaveThisMac)).toBeVisible();
    if (await leaveThisMac.isVisible()) {
      await leaveThisMac.getByRole('button', { name: 'Stop and Add Host' }).click();
    }
    await addHost.getByLabel('Host Name').fill(fqdn);
    expect(seen.some((sent) => onThisMac(sent.url))).toBe(true);
    expect(seen.filter((sent) => onHost(sent.url))).toEqual([]);
    // A wrong code keeps the form, says why and saves nothing.
    await addHost.getByLabel('Code').fill(hostCode === '00000000' ? '11111111' : '00000000');
    await addHost.getByRole('button', { name: 'Add Host' }).click();
    await expect(
      addHost.getByText(`That code didn't work. Make a new one on ${fqdn}.`),
    ).toBeVisible();
    expect(shell.state().hosts).toEqual([]);
    // The right one saves the host and reloads onto it.
    const loadsBeforePairing = loads;
    await addHost.getByLabel('Code').fill(hostCode);
    await addHost.getByRole('button', { name: 'Add Host' }).click();
    await expect.poll(() => shell.state().selected).toBe(hostUrl);
    await expect.poll(() => loads).toBeGreaterThan(loadsBeforePairing);
    await expect(laptop.getByRole('heading', { name: 'Host', exact: true })).toBeVisible();
    await laptop.goto(inboxUrl('&kind=question'));
    await expect(laptop.getByText(stays).first()).toBeVisible();
    // Since the reload, every API request and the stream go to the host, and none to this Mac's own daemon.
    const sinceHost = () => seen.filter((sent) => sent.load > loadsBeforePairing);
    await expect
      .poll(() => sinceHost().some((sent) => sent.url.startsWith(`wss://${fqdn}:4319/events`)))
      .toBe(true);
    expect(sinceHost().some((sent) => sent.url.startsWith(`${hostUrl}/inbox`))).toBe(true);
    expect(sinceHost().filter((sent) => onThisMac(sent.url))).toEqual([]);
    // The token stays in the shell's keeping and the page's memory: never in an address or the page's storage.
    expect(seen.filter((sent) => sent.url.includes('tdb_'))).toEqual([]);
    const stored = await laptop.evaluate(() =>
      [localStorage, sessionStorage]
        .flatMap((storage) =>
          Array.from({ length: storage.length }, (_, index) => {
            const key = storage.key(index) ?? '';
            return `${key}=${storage.getItem(key) ?? ''}`;
          }),
        )
        .join('\n'),
    );
    expect(stored).not.toContain('tdb_');
    // Shown to the builder with the pull request, not asserted on.
    const shot = async (name: string) => {
      const path = testInfo.outputPath(`${name}.png`);
      await laptop.screenshot({ path });
      await testInfo.attach(name, { path, contentType: 'image/png' });
    };

    // The rail names the host, and its switcher lists This Mac, the host and Add Host.
    const rail = laptop.getByRole('navigation', { name: 'Sections', exact: true });
    await rail.getByRole('button', { name: 'Host: mac' }).click();
    const menu = laptop.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'This Mac' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'mac', exact: true })).toBeVisible();
    await shot('switcher');
    await menu.getByRole('menuitem', { name: 'Add Host' }).click();
    await expect(laptop.getByRole('dialog', { name: 'Add Host' })).toBeVisible();
    await shot('add-host-from-switcher');
    await laptop.keyboard.press('Escape');
    await laptop.goto('/settings/host');
    await expect(laptop.getByText('Connected to mac')).toBeVisible();
    await shot('settings-host');
    // A host whose 10db speaks a newer protocol says this app is the older side.
    const health = z
      .looseObject({ protocolVersion: z.number() })
      .parse(
        await (await request.get(`${daemonUrl}/health`, { headers: auth, maxRetries: 2 })).json(),
      );
    const newer = { ...health, protocolVersion: health.protocolVersion + 1 };
    await laptop.route(`${hostUrl}/health`, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            json: newer,
            headers: {
              'access-control-allow-origin': appOrigin,
              'content-type': 'application/json',
            },
          })
        : route.continue(),
    );
    await laptop.reload();
    await expect(laptop.getByText("This app is older than mac's 10db.")).toBeVisible();
    // It says how to update: the command to copy, and Use This Mac, whose daemon fetches the update itself.
    await expect(laptop.getByText('make install-app', { exact: true })).toBeVisible();
    await expect(laptop.getByRole('button', { name: 'Copy Command' })).toBeVisible();
    await expect(laptop.getByRole('button', { name: 'Use This Mac' })).toBeVisible();
    await shot('version-mismatch');
    await laptop.unroute(`${hostUrl}/health`);

    // The switcher's This Mac reloads onto this Mac's own daemon: the rail no longer names the host, and from
    // then on no request goes to it.
    await laptop.goto(inboxUrl('&kind=question'));
    await rail.getByRole('button', { name: 'Host: mac' }).click();
    const loadsBeforeThisMac = loads;
    await menu.getByRole('menuitem', { name: 'This Mac' }).click();
    await expect.poll(() => shell.state().selected).toBeNull();
    await expect.poll(() => loads).toBeGreaterThan(loadsBeforeThisMac);
    await expect(laptop.getByText(stays).first()).toBeVisible();
    await expect(rail.getByRole('button', { name: 'Host: This Mac' })).toBeVisible();
    await expect(laptop.getByText('mac', { exact: true })).toHaveCount(0);
    const sinceThisMac = () => seen.filter((sent) => sent.load > loadsBeforeThisMac);
    expect(sinceThisMac().some((sent) => sent.url.startsWith(`${daemonUrl}/inbox`))).toBe(true);

    // With the stand-in closed, a load onto the host says it is unreachable, never "Starting 10db…".
    const standInPort = laptopStandIn.port;
    await laptopStandIn.close();
    laptopStandIn = undefined;
    expect(sinceThisMac().filter((sent) => onHost(sent.url))).toEqual([]);
    // Add Host for the paired host's name shows it, asking for no code, so the host keeps one device for this Mac.
    await rail.getByRole('button', { name: 'Host: This Mac' }).click();
    await menu.getByRole('menuitem', { name: 'Add Host' }).click();
    await expect(addHost.or(leaveThisMac)).toBeVisible();
    if (await leaveThisMac.isVisible()) {
      await leaveThisMac.getByRole('button', { name: 'Stop and Add Host' }).click();
    }
    await addHost.getByLabel('Host Name').fill(fqdn);
    await expect(addHost.getByText('Already paired with mac')).toBeVisible();
    await expect(addHost.getByLabel('Code')).toHaveCount(0);
    await addHost.getByRole('button', { name: 'Show mac' }).click();
    await expect(laptop.getByRole('heading', { name: 'mac is unreachable' })).toBeVisible();
    await expect(laptop.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(laptop.getByRole('button', { name: 'Use This Mac' })).toBeVisible();
    await expect(laptop.getByText('Starting 10db…')).toHaveCount(0);
    await shot('host-unreachable');
    // Back on the same port, Retry reaches the host again. The window also retries every second by itself, and
    // a try already in flight (from the pause's jump, or a focus wake) can reach the host after it is back and
    // connect the window, which takes the Retry button away before the click lands. So the host's /health is
    // refused until the page itself has seen the click, which a flag set in the click's capture phase says: a
    // try can't pass in the gap between the test saying the host is back and the click arriving. The route is
    // in place before the clock pauses, so the try the pause's jump fires is refused too, and the clock stays
    // paused until Retry's try has reached the host. The jump leaves room for the round trip: a pause at a time already past throws.
    const retryClicked = await laptop.evaluateHandle(() => {
      const flag = { value: false };
      document.addEventListener(
        'click',
        () => {
          flag.value = true;
        },
        { capture: true, once: true },
      );
      return flag;
    });
    let reachedHost = false;
    await laptop.route(`${hostUrl}/health`, async (route) => {
      if (!(await retryClicked.evaluate((flag) => flag.value)))
        return route.abort('connectionrefused');
      reachedHost = true;
      return route.continue();
    });
    await laptop.clock.pauseAt(await laptop.evaluate(() => Date.now() + 500));
    laptopStandIn = await startTlsStandIn({
      fqdn,
      sharePort,
      login: 'e2e@example.com',
      windowOrigin: appOrigin,
      port: standInPort,
    });
    await laptop.getByRole('button', { name: 'Retry' }).click();
    // The clock is still paused, so a /health that reached the host can only be Retry's own try. Query results
    // reach React through a timer the paused clock holds, so the rail is read only after the clock resumes.
    await expect.poll(() => reachedHost).toBe(true);
    await laptop.clock.resume();
    await expect(rail.getByRole('button', { name: 'Host: mac' })).toBeVisible();
    // A host that went away and came back (as it does for an update) is the same paired host: no code was asked.
    await expect(laptop.getByRole('heading', { name: /^Pair Again with / })).toHaveCount(0);
    expect(shell.state().selected).toBe(hostUrl);
    expect(shell.state().hosts).toHaveLength(1);
    await laptop.unroute(`${hostUrl}/health`);

    // What works only on the Mac running 10db says so here and offers the host's way. New Project has no folder
    // panel, which would pick a path on this laptop: the path is typed, and the host's daemon inspects it.
    await laptop.getByRole('button', { name: /^Project: / }).click();
    await laptop.getByRole('button', { name: 'New Project' }).click();
    const newProject = laptop.getByRole('dialog', { name: 'New Project' });
    const folderPath = newProject.getByRole('textbox', { name: 'Folder path' });
    await expect(newProject.getByText('A path on mac')).toBeVisible();
    // The modal's focus trap moves focus from a timer after it opens; a fill and Enter that land first would
    // have their focus taken, and Enter would press the close button instead.
    await expect(folderPath).toBeFocused();
    await folderPath.fill(join(E2E_DIR, 'no-such-checkout'));
    await folderPath.press('Enter');
    await expect(newProject.getByText('Nothing is at this path.')).toBeVisible();
    expect(seen.some((sent) => sent.url.startsWith(`${hostUrl}/folders/inspect`))).toBe(true);
    await shot('remote-new-project');
    await laptop.keyboard.press('Escape');
    // A chat's menu offers only Copy Command, run in a terminal on the host: no app opens on its screen.
    const created = await request.post(`${daemonUrl}/chats`, {
      headers: auth,
      data: { projectId, model: null, tabPosition: 0 },
    });
    expect(created.ok()).toBe(true);
    const chatId = z.looseObject({ id: z.string() }).parse(await created.json()).id;
    await laptop.goto(`/sessions?chat=${chatId}`);
    await laptop.getByRole('option', { selected: true }).click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: 'Copy Command' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Open in Terminal' })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'Copy Command' }).click();
    const copying = laptop.getByRole('dialog', { name: 'Copy Command' });
    await expect(copying.getByText('Run it in a terminal on mac.')).toBeVisible();
    await shot('remote-copy-command');
    await laptop.keyboard.press('Escape');
    expect(
      (await request.post(`${daemonUrl}/chats/${chatId}/archive`, { headers: auth })).ok(),
    ).toBe(true);
    // Remote Access is the host's own: one line, and no switch that would cut this window off.
    await laptop.goto('/settings/remote-access');
    await expect(laptop.getByText(/^Remote Access is set on mac itself/)).toBeVisible();
    await shot('remote-access-on-host');
    await laptop.goto('/settings/capacity');
    await expect(laptop.getByText('Tasks at Once on mac').first()).toBeVisible();
    await shot('remote-capacity');

    // A sign-in started here runs on the host, so its drawer says where to finish it and nothing opens on this Mac.
    const claudeId = await createAccount(
      request,
      AccountKind.ClaudeSubscription,
      REMOTE_ACCOUNTS.claude,
    );
    await createAccount(request, AccountKind.CodexSignin, REMOTE_ACCOUNTS.codex);
    await laptop.goto('/settings/accounts');
    const accounts = laptop.getByRole('table', { name: 'Accounts' });
    const nothingOpened = async () => {
      // Read before any navigation, which starts the record again.
      const calls = await laptop.evaluate(
        () => (window as unknown as { tauriCalls: TauriCall[] }).tauriCalls,
      );
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.filter((call) => call.cmd === 'plugin:opener|open_url')).toEqual([]);
      expect(laptopContext.pages()).toHaveLength(1);
    };
    await accounts.getByRole('button', { name: `Open ${REMOTE_ACCOUNTS.claude}` }).click();
    const claude = laptop.getByRole('dialog', { name: REMOTE_ACCOUNTS.claude });
    await expect(
      claude.getByText('This opens a browser on mac. Finish it there (Screen Sharing).'),
    ).toBeVisible();
    await claude.getByRole('button', { name: 'Connect', exact: true }).click();
    const claudeWaits = claude.getByText(/^Waiting for you to sign in on mac\./);
    await expect(claudeWaits).toBeVisible();
    await nothingOpened();
    await shot('remote-claude-sign-in');
    // It ends on the host, and the open drawer hears of it with no reload.
    const loadsBeforeEnd = loads;
    expect(
      (await request.delete(`${daemonUrl}/accounts/${claudeId}/connect`, { headers: auth })).ok(),
    ).toBe(true);
    await expect(claudeWaits).toBeHidden();
    await claude.getByRole('button', { name: 'Check Sign-In' }).click();
    await claude.getByRole('button', { name: 'Confirm' }).click();
    await expect(claude).toHaveAccessibleName(`${REMOTE_ACCOUNTS.claude} · builder@example.com`);
    await claude.getByRole('button', { name: 'Close' }).click();
    await expect(
      accounts.getByRole('row', { name: new RegExp(REMOTE_ACCOUNTS.claude) }).getByText('Ready'),
    ).toBeVisible();
    expect(loads).toBe(loadsBeforeEnd);
    // A ChatGPT plan's page calls back to a port on the host: the drawer gives the forward and the link to copy.
    await accounts.getByRole('button', { name: `Open ${REMOTE_ACCOUNTS.codex}` }).click();
    const codex = laptop.getByRole('dialog', { name: REMOTE_ACCOUNTS.codex });
    await expect(codex.getByText('Sign in on mac', { exact: true })).toBeVisible();
    await expect(codex.getByText(`ssh -N -L 1455:localhost:1455 ${fqdn}`)).toBeVisible();
    await codex.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(codex.getByRole('button', { name: 'Copy Sign-In Link' })).toBeVisible();
    await nothingOpened();
    await shot('remote-chatgpt-sign-in');
    await codex.getByRole('button', { name: 'Cancel' }).click();
    await expect(codex.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
    await codex.getByRole('button', { name: 'Close' }).click();
    await expect(codex).toBeHidden();
    // A key is typed here and kept there. Saving one would write the login Keychain, so its request is dropped.
    await laptop.route(/\/accounts\/[^/]+\/secret$/, (route) => route.abort());
    await laptop.getByRole('button', { name: 'Add Account' }).click();
    const addForm = laptop.getByRole('dialog', { name: 'Add Account' });
    await addForm.getByLabel('Kind').click();
    await laptop.getByRole('option', { name: 'Anthropic API key' }).click();
    await addForm.getByRole('textbox', { name: 'Label' }).fill(REMOTE_ACCOUNTS.keyed);
    await addForm.getByRole('textbox', { name: 'Monthly Cap (USD)' }).fill('50');
    await addForm.getByRole('button', { name: 'Create' }).click();
    await expect(addForm).toBeHidden();
    const keyed = laptop.getByRole('dialog', { name: REMOTE_ACCOUNTS.keyed });
    await expect(keyed.getByText("Kept in mac's login Keychain. Never shown again.")).toBeVisible();
    await shot('remote-keyed-account');
    await keyed.getByLabel('API key', { exact: true }).fill('not-a-key');
    await keyed.getByRole('button', { name: 'Save Secret' }).click();
    await expect(keyed.getByRole('alert')).toContainText("Couldn't reach the daemon");
    const secretsSent = seen.filter((sent) => sent.url.endsWith('/secret'));
    expect(secretsSent.length).toBeGreaterThan(0);
    expect(secretsSent.filter((sent) => !sent.url.startsWith(`${hostUrl}/accounts/`))).toEqual([]);
    await laptop.unroute(/\/accounts\/[^/]+\/secret$/);

    // A Plan chat on the host sees a screen the window draws. This Mac's own page goes away, as it would take
    // the request; the window's frame opens at the host's address with no token and reads over the window's.
    await page.goto('about:blank');
    await openNewPlan(laptop);
    const loadsBeforeScreen = loads;
    await laptop.getByRole('textbox', { name: 'Message' }).fill('Please see the board at 900');
    await laptop.keyboard.press('ControlOrMeta+Enter');
    const caption = 'I saw the board: 1 picture.';
    // A refusal fails with its reason, not as a timeout: the daemon answers within 20 s either way.
    const reply = laptop
      .getByText(caption, { exact: true })
      .or(laptop.getByText(/^I could not see it:/));
    await expect(reply).toBeVisible({ timeout: 30_000 });
    await expect(reply).toHaveText(caption, { timeout: 1_000 });
    await expect(laptop.getByRole('img', { name: /The Board at 900×900/ })).toBeVisible();
    const frames = seen.filter(
      (sent) => sent.load >= loadsBeforeScreen && sent.url.includes('render=window'),
    );
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.filter((sent) => !sent.url.includes(encodeURIComponent(hostUrl)))).toEqual([]);
    expect(seen.filter((sent) => sent.url.includes('tdb_'))).toEqual([]);
    await shot('see-screen-from-window');
    // Out of sight, the window refuses in its own words; the daemon's 20 s limit would give others. Headless
    // Chromium never hides a page, so the page is told it is hidden.
    await laptop.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await laptop.getByRole('textbox', { name: 'Message' }).fill('Please see the board at 900');
    await laptop.keyboard.press('ControlOrMeta+Enter');
    const refusal = laptop.getByText(/^I could not see it:/);
    await expect(refusal).toBeVisible({ timeout: 30_000 });
    await expect(refusal).toHaveText(
      /^I could not see it: 10db's window is hidden, closed or minimised/,
      { timeout: 1_000 },
    );
    await laptop.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // Later specs open Sessions on its first session, so the chat this one made is archived.
    const chats = z
      .array(z.looseObject({ id: z.string(), projectId: z.string() }))
      .parse(
        await (
          await request.get(`${daemonUrl}/chats?open=1`, { headers: auth, maxRetries: 2 })
        ).json(),
      );
    for (const chat of chats.filter((c) => c.projectId === projectId))
      await request.post(`${daemonUrl}/chats/${chat.id}/archive`, { headers: auth });
    await page.goto('/settings/devices');

    // This Mac lists the window's Mac, and revoking it brings up Pair Again there, keeping the host's entry and its
    // Keychain item: a 401 may come from another 10db at the host's address. One device was added, so showing the
    // host through Add Host paired nothing again. The phone's Chromium reads as a Mac too, and both are named
    // "Mac", so its row is found by the device it added.
    await expect(pairDialog).toBeHidden();
    const devicesAfter = await deviceIds();
    const added = devicesAfter.filter((id) => !devicesBefore.includes(id));
    expect(added).toHaveLength(1);
    const macRow = page.locator('tbody tr').nth(devicesAfter.indexOf(added[0] ?? ''));
    await expect(macRow).toContainText('macOS');
    await macRow.getByRole('button', { name: /^Revoke / }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
    await expect(laptop.getByRole('heading', { name: /^Pair Again with / })).toBeVisible();
    await expect(laptop.getByLabel('Code')).toBeVisible();
    await expect(laptop.getByRole('button', { name: 'Use This Mac' })).toBeVisible();
    await expect(laptop.getByText(/^mac didn't accept this Mac's key\./)).toBeVisible();
    expect(shell.state()).toMatchObject({
      selected: hostUrl,
      paired: [hostUrl],
      rejected: [hostUrl],
    });
    expect(shell.state().hosts.map((host) => host.url)).toEqual([hostUrl]);
    await shot('pair-again-rejected');
    // Remove drops the host and its key and goes back to This Mac.
    await laptop.getByRole('button', { name: 'Remove mac' }).click();
    await expect.poll(() => shell.state().selected).toBeNull();
    expect(shell.state()).toMatchObject({ hosts: [], paired: [], rejected: [] });
    await expect(rail).toBeVisible();
    // The rail always names the shown Mac, so with the host gone it names This Mac.
    await expect(rail.getByRole('button', { name: /^Host: / })).toHaveCount(1);
    await expect(rail.getByRole('button', { name: 'Host: This Mac' })).toBeVisible();

    // The Mac goes out of the phone's reach: once it has failed for 10 s, the phone says so and what to check.
    await standIn.close();
    standIn = undefined;
    await expect(mobile.getByText("Can't reach your Mac")).toBeVisible({ timeout: 30_000 });
  } finally {
    // A failure here must not hide the test's own, nor keep the browsers open.
    await archiveRemoteAccounts(request).catch(() => undefined);
    await laptopBrowser?.close();
    await laptopStandIn?.close();
    await browser?.close();
    await standIn?.close();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});
