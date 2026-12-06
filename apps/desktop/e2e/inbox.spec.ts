import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { ANSWERER_HEADER, Answerer } from '@10db/contracts';
import { z } from 'zod';
import { OpenCards, resolveCards, toolsAreInstalled } from './inbox-cards';
import { daemonUrl } from './daemon-url';
import { E2E_DATA, E2E_DIR } from './paths';
import { test } from './routed-test';
import { auth, createProject } from './shape-project';

// Core flow 3: the builder answers Inbox cards from the keyboard. The questions are written into the
// idle daemon's database, into a project of their own, and answered again when the spec ends so no
// later spec reads them. The phone flow that ends this core flow is in inbox-phone.spec.ts.

const PROJECT_NAME = 'e2e-inbox';

test.describe.configure({ mode: 'serial' });

let projectId = '';
let oomProjectId = '';
/** A guardrail file the project's repository commits, which a lane's write changes in the stray-write check. */
const WORKFLOW = '.github/workflows/ci.yml';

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
  await resolveCards(request, [projectId, oomProjectId]);
});

test('answering a question with a digit and Enter selects the next row and lowers the badge', async ({
  page,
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
    '10db couldn\'t prove "The greeting names the user" on Greet by name after 3 attempts';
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
    await page.goto('/settings/lane-permissions');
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
  await expect.poll(() => readFileSync(file, 'utf8')).toBe('on: push\n');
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
  await expect(page.getByRole('radio', { name: /Keep Trying/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Change the Task/ })).toBeVisible();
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
  await page.addInitScript((id) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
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
      .getByText('Hold', { exact: true })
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
  } finally {
    // Later specs run under the builder's list, so it goes back to how it was.
    const restored = await request.put(`${daemonUrl}/settings/watchpoints`, {
      headers: auth,
      data: yoursBefore,
    });
    expect(restored.ok()).toBe(true);
  }
});
