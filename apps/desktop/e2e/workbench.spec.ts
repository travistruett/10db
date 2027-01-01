import { createServer as httpServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  ANSWERER_HEADER,
  Answerer,
  AreaDef,
  DevUiConnectionDto,
  handOffTo,
  VerifyStep,
  WorkbenchSetupDto,
} from '@10db/contracts';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { inConversationColumn } from './conversation-column';
import { daemonUrl } from './daemon-url';
import { expectAccessible } from './expect-accessible';
import { FIXTURE_APP_FILES } from './fixture-app';
import { E2E_DATA, E2E_TOKEN } from './paths';
import { freePorts } from './ports';
import { runSeed } from './run-seed';
import { resizePage } from './resize-page';
import { seedProof } from './seed-proof';
import { auth, createProject } from './shape-project';
import { fakeTauriWindow, type TauriCall } from './tauri-window';
import { selectProject } from './select-project';

// Runs after window-csp.spec.ts (files run in name order with one worker); it adds its own project, on its
// own repository, and selects it. The fake adapter answers the two pages from script-book.json:
// Settings is Ready after its first turn and works on the builder's message until a second one adds to
// its turn; People asks a question first.

/**
 * An app that names its routes in code, with three views and a component they share. The project
 * starts with one area and no page; the setup makes the pages.
 */
const APP: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify({
    name: 'workbench-app',
    scripts: { dev: 'node dev-server.mjs' },
  }),
  // The app the pass's copy runs: it listens where 10db tells it and answers every page route.
  'dev-server.mjs': [
    "import { createServer } from 'node:http';",
    "createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>app</title><h1>${req.url}</h1>`); })",
    "  .listen(Number(process.env.PORT), '127.0.0.1');",
    '',
  ].join('\n'),
  'src/router.tsx': [
    "import { createRoute } from '@tanstack/react-router';",
    "import { SettingsView } from './views/settings/settings-view';",
    "import { PeopleView } from './views/people/people-view';",
    "import { BillingView } from './views/billing/billing-view';",
    "const settings = createRoute({ path: '/settings', component: SettingsView });",
    "const people = createRoute({ path: '/people', component: PeopleView });",
    "const billing = createRoute({ path: '/billing', component: BillingView });",
    '',
  ].join('\n'),
  'src/views/settings/settings-view.tsx': "import { Button } from '../../ui/button';\n",
  'src/views/people/people-view.tsx': "import { Button } from '../../ui/button';\n",
  'src/views/billing/billing-view.tsx': "import { Button } from '../../ui/button';\n",
  'src/ui/button.tsx': 'export const Button = () => null;\n',
  // A folder of three packages one area holds: the setup offers to split it, one area per package.
  ...Object.fromEntries(
    ['auth', 'orders', 'search'].flatMap((pkg) => [
      [`server/${pkg}/package.json`, `{ "name": "${pkg}" }\n`],
      [`server/${pkg}/index.ts`, 'export {};\n'],
    ]),
  ),
  'server/README.md': 'The server.\n',
};

const Live = z.array(
  z.looseObject({
    pass: z.looseObject({
      projectId: z.string(),
      copy: z.looseObject({ appUrl: z.string().nullable(), folder: z.string().nullable() }),
    }),
    pages: z.array(z.looseObject({ label: z.string(), taskId: z.string() })),
  }),
);
const TaskIds = z.array(z.looseObject({ id: z.string() }));
const TaskAreas = z.array(z.looseObject({ title: z.string(), areas: z.array(z.string()) }));
/** Titles only: the list's row for a task done and merged names no areas. */
const TaskTitles = z.array(z.looseObject({ title: z.string() }));
const Labelled = z.array(z.looseObject({ id: z.string(), areas: z.array(AreaDef) }));
const ProjectSettings = z.array(
  z.looseObject({ id: z.string(), appStartCommand: z.string().nullable() }),
);

/** Setup's primary button: "Add 3 Pages" while pages are ticked, "Apply" when only settings change. */
const APPLY = /^(Apply|Add \d+ Pages?)$/;

/** Where the thread checks save a screenshot per width, when set. */
const SHOTS = process.env['E2E_SCREENSHOT_DIR'];

/** A real 1×1 PNG, as a screenshot pasted into the composer would be. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** What the page recorded since it loaded: the announcer's messages and every queue row's lines. */
interface Recorded {
  readonly announced: string[];
  readonly rowLines: string[];
}

/**
 * Records, from the page's first paint, each message the Workbench's live region says and each line
 * a queue row shows, however briefly: a sign-off that lands at once shows "Signing off…" for a moment.
 */
function record(): void {
  const recorded: Recorded = { announced: [], rowLines: [] };
  Object.assign(window, { recorded });
  new MutationObserver(() => {
    const region = document.querySelector('[aria-label="UI Workbench announcements"]');
    const said = region?.textContent ?? '';
    if (said !== '' && recorded.announced.at(-1) !== said) recorded.announced.push(said);
    for (const row of document.querySelectorAll('[aria-label="Open pages"] li')) {
      const line = row.textContent;
      if (!recorded.rowLines.includes(line)) recorded.rowLines.push(line);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

async function recorded(page: Page): Promise<Recorded> {
  // The page's own record, read back as it was written.
  return page.evaluate(() => (window as unknown as { recorded: Recorded }).recorded);
}

function row(page: Page, area: string): Locator {
  return page
    .getByRole('list', { name: 'Open pages' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: new RegExp(`^${area}`) }) });
}

async function queueOrder(page: Page): Promise<string[]> {
  return page
    .getByRole('list', { name: 'Open pages' })
    .getByRole('listitem')
    .evaluateAll((items) =>
      items.map((item) => item.querySelector('button span:not([data-testid])')?.textContent ?? ''),
    );
}

/** The frame's panel; `data-panel` is also a conversation's own attribute, so the frame's values are named. */
const framePanel = (page: Page) =>
  page.locator('[data-panel="column"], [data-panel="hidden"], [data-panel="sheet"]');

/** The pass's queue is drawn exactly once at any width, in the panel, the sheet or the strip. */
async function oneQueue(page: Page, width: number) {
  await expect(
    page.getByRole('list', { name: 'Open pages' }),
    `one queue at ${String(width)}`,
  ).toHaveCount(1);
}

async function expectNoSideways(page: Page, width: number) {
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(sideways, `the page scrolls sideways at ${String(width)}`).toBe(false);
}

/**
 * At `width` with the panel drawn (a wide window), the panel's head names the view, its ⋯ menu
 * (Finish, Discard) is on the actions bar over the queue, not in the title row, on screen, the title row
 * names the shown page, and nothing scrolls sideways.
 */
async function panelHeadFits(page: Page, width: number) {
  await resizePage(page, width, 900);
  const head = framePanel(page).locator(':scope > [data-tauri-drag-region]');
  await expect(head).toContainText('UI Workbench');
  await expect(head.getByRole('button', { name: 'More actions', exact: true })).toHaveCount(0);
  const menu = await framePanel(page)
    .getByRole('button', { name: 'More actions', exact: true })
    .boundingBox();
  expect(menu, `the ⋯ menu is drawn on the panel's actions bar at ${String(width)}`).not.toBeNull();
  if (menu !== null)
    expect(menu.x + menu.width, `the ⋯ menu is on screen at ${String(width)}`).toBeLessThanOrEqual(
      width,
    );
  // The title row names a page, not the pass.
  await expect(page.locator('[data-title-row]').getByRole('heading', { level: 1 })).toHaveText(
    /^(Settings|People)$/,
  );
  await oneQueue(page, width);
  await expectNoSideways(page, width);
}

/**
 * At `width` with no panel drawn (a window under 1000 px), the pass's line in the title row is drawn (cut
 * with an ellipsis when it must, its whole text in the heading's tooltip), its ⋯ menu (Finish, Discard) is
 * on screen on the actions bar over the queue's strip, the content box stops a gutter short of the window's edge and nothing scrolls sideways.
 */
async function headerFits(page: Page, width: number) {
  await resizePage(page, width, 900);
  const title = page.getByRole('heading', { level: 1, name: /· 1 committed/ });
  await expect(title).toBeVisible();
  await expect(title).toHaveAttribute('title', /· 1 committed/);
  const row = await page.locator('[data-title-row]').boundingBox();
  const line = await title.boundingBox();
  expect(row, `the title row is drawn at ${String(width)}`).not.toBeNull();
  expect(line, `the line is drawn at ${String(width)}`).not.toBeNull();
  if (row !== null && line !== null)
    expect(
      line.x + line.width,
      `the line stays in the title row at ${String(width)}`,
    ).toBeLessThanOrEqual(row.x + row.width);
  const menu = await page.getByRole('button', { name: 'More actions', exact: true }).boundingBox();
  expect(menu, `the ⋯ menu is drawn at ${String(width)}`).not.toBeNull();
  if (menu !== null)
    expect(menu.x + menu.width, `the ⋯ menu is on screen at ${String(width)}`).toBeLessThanOrEqual(
      width,
    );
  // The content sits in the frame's rounded box, a gutter in from the window's right edge.
  const content = await page.locator('main').boundingBox();
  expect(content, `the content is drawn at ${String(width)}`).not.toBeNull();
  if (content !== null)
    expect(
      width - (content.x + content.width),
      `the content box stops short of the window's edge at ${String(width)}`,
    ).toBeGreaterThanOrEqual(4);
  await oneQueue(page, width);
  await expectNoSideways(page, width);
}

/**
 * A short window's height. The e2e's browser cannot take pictures, so after Try Again the header keeps its
 * pictures line ("Pictures blocked: …", with Try Again) as one more row than a window with working pictures has.
 */
const SHORT_WINDOW = 460;

/**
 * In a window shorter than the page's thread, the window itself never scrolls: the thread scrolls
 * inside the page, so the rail, the title row and the queue stay put and the composer stays at
 * the window's foot.
 */
async function threadScrollsInside(page: Page, region: Locator, label: string, width: number) {
  // The frame draws a width's band from a late `resize` listener: read the window only once it has.
  await resizePage(page, width, SHORT_WINDOW);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const root = document.documentElement;
          return (
            root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1
          );
        }),
      { message: `the window scrolls at ${String(width)}x${String(SHORT_WINDOW)}` },
    )
    .toBe(false);
  // A thread read at its end stays at its end as the window shrinks, as a chat does.
  const messages = region.getByRole('group', { name: 'Messages' });
  await expect
    .poll(() => messages.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight), {
      message: `the thread keeps its newest message in view at ${String(width)}x${String(SHORT_WINDOW)}`,
    })
    .toBeLessThanOrEqual(2);
  const composer = region.getByRole('textbox', { name: `Message to ${label}` });
  await expect(
    composer,
    `the composer is drawn at ${String(width)}x${String(SHORT_WINDOW)}`,
  ).toBeVisible();
  await expect
    .poll(
      async () => {
        const box = await composer.boundingBox();
        return box === null ? null : box.y + box.height;
      },
      { message: `the composer is on screen at ${String(width)}x${String(SHORT_WINDOW)}` },
    )
    .toBeLessThanOrEqual(SHORT_WINDOW);
  if (SHOTS !== undefined)
    await page.screenshot({ path: join(SHOTS, `e2e-workbench-thread-${String(width)}.png`) });
}

/**
 * What every stage does on its fresh page before it opens the Workbench: the Claude check answered, the
 * project selected, dark, and the page's record started.
 */
async function prepareWorkbenchPage(page: Page, projectId: string): Promise<void> {
  await claudeIsInstalled(page);
  await page.addInitScript((id) => {
    // The project stays whichever the test selected last.
    if (window.localStorage.getItem('tendb.project') === null)
      window.localStorage.setItem('tendb.project', JSON.stringify(id));
    // Dark, which a reload keeps.
    if (window.localStorage.getItem('mantine-color-scheme-value') === null)
      window.localStorage.setItem('mantine-color-scheme-value', 'dark');
  }, projectId);
  await page.addInitScript(record);
}

// The pass runs as stages of one serial block, each inside the default time limit: a stage that fails
// skips the ones after it, and each stage gets a fresh page that opens the Workbench again.
test.describe.serial('the pass', () => {
  let projectId = '';
  // What the live region said, kept across the stages' pages.
  const announced: string[] = [];
  // The folder of the pass's copy, which Open in Editor is handed.
  let copyFolder: string | null | undefined;

  test('opens a pass on two pages', async ({ page, request }) => {
    projectId = await createProject(
      request,
      'workbench',
      [
        { name: 'repo', globs: ['**'], catchAll: true },
        { name: 'server', globs: ['server/**'] },
      ],
      APP,
    );
    // An open task names the server area, so its split is offered as a row and retags the task.
    const serverTask = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      data: { title: 'Server work', acceptanceCriteria: ['it is done'], areas: ['server'] },
    });
    expect(serverTask.ok()).toBe(true);
    const patched = await request.patch(`${daemonUrl}/projects/${projectId}`, {
      headers: { ...auth, [ANSWERER_HEADER]: Answerer.Builder },
      // Allow localhost is on, as the builder turns it on at the start page: a pass's copy waits for it.
      data: {
        appUrl: `http://127.0.0.1:${String((await freePorts(1))[0])}`,
        sandboxLoopback: true,
      },
    });
    expect(patched.ok()).toBe(true);

    await prepareWorkbenchPage(page, projectId);

    // No page area yet: the setup, narrow and wide, dark. Billing is left out; Apply makes the pages.
    await page.setViewportSize({ width: 480, height: 900 });
    await page.goto('/workbench');
    await expect(
      page.getByRole('heading', { name: 'Set up workbench for the UI Workbench' }),
    ).toBeVisible();
    const billing = page.getByRole('checkbox', { name: 'Billing', exact: true });
    await expect(billing).toBeChecked();
    if (SHOTS !== undefined) {
      const requirements = page.getByRole('region', { name: 'Preview and sharing' });
      await requirements.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(SHOTS, 'e2e-workbench-setup-prerequisites.png') });
    }
    await billing.uncheck();
    await expect(
      page.getByRole('checkbox', { name: 'Split server into 4 areas, one per package' }),
    ).toBeChecked();
    await page.getByRole('button', { name: APPLY }).click();
    // The project's run proved a file but changed more than it: the app isn't worked out until the commit, and the
    // start page shows its pages, which wait behind setup until a proof lands.
    await seedProof(request, projectId, ['10db.json', 'server/start.sh']);

    // The start page's list of pages, narrow and dark, then wide.
    await page.setViewportSize({ width: 480, height: 900 });
    await expect(page.getByRole('checkbox', { name: 'Settings', exact: true })).toBeVisible();
    // With nothing ticked there is no start bar.
    await expect(page.locator('[data-start-bar]')).toHaveCount(0);
    // The one Apply split the server area and gave its open task every part, so it lost no file.
    const tasks = await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      maxRetries: 2,
    });
    expect(
      TaskAreas.parse(await tasks.json()).find((task) => task.title === 'Server work')?.areas,
    ).toEqual(['server-shared', 'auth', 'orders', 'search']);

    await page.setViewportSize({ width: 1280, height: 900 });
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'workbench-start.png') });
    // Scan for Pages reads the repository again and shows what it found before anything is saved: Billing,
    // left out above, is offered unticked.
    const findPages = page.getByRole('button', { name: 'Scan for Pages', exact: true });
    const setupProposal = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith('/workbench-setup'),
    );
    await findPages.click();
    const found = page.getByRole('dialog', { name: 'Pages in workbench' });
    await expect(found.getByRole('checkbox', { name: 'Billing', exact: true })).not.toBeChecked();
    // What sharing still needs is said here and in Share for Review, never in the start bar.
    await expect(found.getByRole('button', { name: 'Set Up Review Links' })).toBeVisible();
    await found.getByRole('checkbox', { name: 'Billing', exact: true }).check();
    const staleProposal = WorkbenchSetupDto.parse(await (await setupProposal).json());
    const refreshedProposal = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith('/workbench-setup'),
    );
    const changedElsewhere = await request.patch(`${daemonUrl}/projects/${projectId}`, {
      headers: { ...auth, [ANSWERER_HEADER]: Answerer.Builder },
      data: { name: 'workbench-from-another-client', appStartCommand: 'make my-other-start' },
    });
    expect(changedElsewhere.ok()).toBe(true);
    const staleApply = await request.patch(`${daemonUrl}/projects/${projectId}`, {
      headers: { ...auth, [ANSWERER_HEADER]: Answerer.Builder },
      data: { workbenchRevision: staleProposal.revision, appStartCommand: 'make up' },
    });
    expect(staleApply.status()).toBe(409);
    const projectRead = await request.get(`${daemonUrl}/projects`, { headers: auth });
    expect(
      ProjectSettings.parse(await projectRead.json()).find((project) => project.id === projectId)
        ?.appStartCommand,
    ).toBe('make my-other-start');
    // The project event refreshes the proposal while keeping the builder's still-applicable tick.
    expect((await refreshedProposal).ok()).toBe(true);
    await expect(
      page.getByRole('dialog', { name: 'Pages in workbench-from-another-client' }),
    ).toBeVisible();
    await expect(found.getByRole('button', { name: APPLY })).toBeEnabled();
    await expect(found.getByRole('checkbox', { name: 'Billing', exact: true })).toBeChecked();
    await found.getByRole('button', { name: 'Cancel' }).click();
    await expect(found).toHaveCount(0);
    await expect(findPages).toBeFocused();
    await page.getByRole('checkbox', { name: 'Settings', exact: true }).check();
    await page.getByRole('checkbox', { name: 'People', exact: true }).check();
    const login = (command: string | null) =>
      request.patch(`${daemonUrl}/projects/${projectId}`, {
        headers: { ...auth, [ANSWERER_HEADER]: Answerer.Builder },
        data: { devLoginCommand: command },
      });
    // The pass's pages each run their own Build cell until the builder picks; the pick goes with Start Pass.
    const bar = page.locator('[data-start-bar]');
    const choice = bar.getByRole('button', { name: 'Model and effort' });
    await expect(bar).toContainText('2 pages');
    await choice.click();
    await page
      .getByRole('menuitemradio', { name: /^Claude (Opus|Sonnet)/ })
      .first()
      .click();
    await choice.click();
    await page.getByRole('menuitem', { name: /^Effort/ }).hover();
    await page.getByRole('menuitemradio', { name: 'High', exact: true }).click();
    await expect(bar).toContainText(/Claude .+ High/);
    const opening = page.waitForRequest(
      (sent) => sent.method() === 'POST' && /\/projects\/[^/]+\/passes$/.test(sent.url()),
    );
    await page.getByRole('button', { name: 'Start Pass', exact: true }).click();
    expect((await opening).postDataJSON()).toMatchObject({
      model: expect.stringMatching(/^claude-/),
      effort: 'high',
    });
    // The start page shows the copy's progress, and the workspace opens at once: the pass opens for page edits and
    // its pictures wait.
    const copyCard = page.getByRole('region', { name: "The pass's copy" });
    await expect(copyCard).toBeVisible();
    await expect(row(page, 'Settings')).toContainText('Waiting for your note');
    await expect(copyCard).toHaveCount(0);
    const waitLine = page.getByText(/^Pictures wait for 10db\.json/);
    await expect(waitLine).toBeVisible();
    // A page takes an edit meanwhile.
    await row(page, 'Settings')
      .getByRole('button', { name: /^Settings/ })
      .click();
    await expect(
      page
        .getByRole('region', { name: 'Settings' })
        .getByRole('textbox', { name: 'Message to Settings' }),
    ).toBeEnabled();
    // The run's proof comes in (the dev login exits 2): the pass picks its app up, the wait goes, and the app's
    // check says why its pictures are blocked.
    // Seeding writes directly to SQLite, outside the daemon's event bus. Make the real project
    // edit afterwards so the waiting pass sees the new proof on the resulting ProjectChanged.
    await seedProof(request, projectId);
    expect((await login('exit 2')).ok()).toBe(true);
    await expect(waitLine).toHaveCount(0);
    const blocked = page.getByText('Pictures blocked: The dev login command failed (exit 2)');
    await expect(blocked).toBeVisible();
    // The copy's clock is the daemon's, so a reopened Workbench keeps it.
    const liveCopy = async () =>
      z
        .array(
          z.object({
            pass: z.object({
              copy: z.object({
                phaseAt: z.string().nullable(),
                verdict: z.object({ failed: z.string().nullable() }).nullable(),
              }),
            }),
          }),
        )
        .parse(
          await (await request.get(`${daemonUrl}/passes?live=true`, { headers: auth })).json(),
        )[0]?.pass.copy;
    const opened = (await liveCopy())?.phaseAt ?? null;
    expect(opened).not.toBeNull();
    await page.reload();
    await expect(blocked).toBeVisible();
    expect((await liveCopy())?.phaseAt ?? null).toBe(opened);
    // Fixing the login and pressing Try Again checks the app again: the pictures are no longer blocked.
    expect((await login(null)).ok()).toBe(true);
    await page.getByRole('button', { name: 'Try Again', exact: true }).click();
    await expect(blocked).toHaveCount(0);
    // Wait for a settled result. The initial invalidation also clears the old failure.
    await expect
      .poll(async () => {
        const verdict = (await liveCopy())?.verdict;
        return verdict != null && verdict.failed !== VerifyStep.SignInCommand;
      })
      .toBe(true);
    await expect(page.getByText('Checking pictures…')).toHaveCount(0);

    // On the Board a page waiting on its first message is in no line: its drawer says where it runs,
    // with no place in line and no Run Next.
    await page.goto('/board');
    await page
      .getByRole('list', { name: 'In progress tasks' })
      .getByRole('button', { name: /^Settings/ })
      .first()
      .click();
    const status = page.getByRole('dialog', { name: 'Task' }).getByTestId('task-now');
    await expect(status.getByText('In the UI Workbench', { exact: true })).toBeVisible();
    await expect(status.getByText('It runs when you write to it there.')).toBeVisible();
    await expect(status.getByText(/in line/)).toHaveCount(0);
    await expect(status.getByRole('button', { name: 'Run Next' })).toHaveCount(0);
    await page.goto('/workbench');
  });

  test('answers one page in place', async ({ browser, page, request }) => {
    await prepareWorkbenchPage(page, projectId);
    await page.goto('/workbench');

    // The pages open waiting on the builder; each is sent its first message on its own page.
    for (const area of ['Settings', 'People']) {
      await expect(row(page, area)).toContainText('Waiting for your note');
      await row(page, area)
        .getByRole('button', { name: new RegExp(`^${area}`) })
        .click();
      const first = page
        .getByRole('region', { name: area })
        .getByRole('textbox', { name: `Message to ${area}` });
      await first.fill('these feel cramped');
      await first.press('Meta+Enter');
    }

    // People asks, so it rises to the top of the queue; it is answered on the page.
    await expect(row(page, 'People')).toContainText('Asks a question');
    expect((await queueOrder(page))[0]).toBe('People');
    await row(page, 'People')
      .getByRole('button', { name: /^People/ })
      .click();
    const people = page.getByRole('region', { name: 'People' });
    await expect(people.getByText('Which spacing?', { exact: true })).toBeVisible();
    await people.getByRole('radio', { name: /Roomy/ }).check();
    await people.getByRole('button', { name: 'Send Answer' }).click();
    await expect(row(page, 'People')).toContainText('Ready');
    await expect(row(page, 'Settings')).toContainText('Ready');

    // A Ready page selected.
    await row(page, 'Settings')
      .getByRole('button', { name: /^Settings/ })
      .click();
    const settings = page.getByRole('region', { name: 'Settings' });
    await expect(settings.getByText('Tidied the settings form.')).toBeVisible();
    // The turn's finished calls fold; opened, the Bash call is a row with its command and its output.
    await settings.getByRole('button', { name: /^Worked/ }).click();
    await settings.getByRole('button', { name: /git status --short/ }).click();
    await expect(settings.getByTestId('command-output')).toHaveText(
      'nothing to commit, working tree clean',
    );
    // A denied call's notice draws its fenced command as a code block, with no backticks on screen.
    await expect(settings.locator('code', { hasText: /^git push origin main$/ })).toHaveCSS(
      'display',
      'block',
    );
    await expect(settings.getByText('```')).toHaveCount(0);
    await resizePage(page, 1280, 900);
    await expectAccessible(page, 'workbench, a Ready page');
    announced.push(...(await recorded(page)).announced);
    await page.reload();
    await expect(settings.getByText('Tidied the settings form.')).toBeVisible();

    // The same page in 10db's own dev UI, as Open in Browser hands it over: its token may not read a
    // task's thread, and the thread says so instead of standing empty.
    const handed = DevUiConnectionDto.parse(
      await (await request.get(`${daemonUrl}/dev-ui/connection`, { headers: auth })).json(),
    );
    const app = new URL(page.url());
    const context = await browser.newContext();
    try {
      const devUi = await context.newPage();
      await prepareWorkbenchPage(devUi, projectId);
      await devUi.goto(
        handOffTo(new URL('/workbench', app).href, app.origin, {
          url: daemonUrl,
          token: handed.token,
        }),
      );
      await row(devUi, 'Settings')
        .getByRole('button', { name: /^Settings/ })
        .click();
      const withheld = devUi.getByRole('region', { name: 'Settings' });
      await expect(
        withheld.getByText('This conversation is shown only in the 10db app', { exact: true }),
      ).toBeVisible();
      await expect(withheld.getByText('Loading the thread…')).toHaveCount(0);
      await devUi.unrouteAll({ behavior: 'ignoreErrors' });
    } finally {
      await context.close();
    }
  });

  test('sends a picture to the other page', async ({ page, request }) => {
    await prepareWorkbenchPage(page, projectId);
    await page.goto('/workbench');
    // A Ready page selected, as the reload kept it.
    await row(page, 'Settings')
      .getByRole('button', { name: /^Settings/ })
      .click();
    const settings = page.getByRole('region', { name: 'Settings' });
    await expect(settings.getByText('Tidied the settings form.')).toBeVisible();

    // A message with a picture: the picture is drawn with its file name, and the page works.
    const message = settings.getByRole('textbox', { name: 'Message to Settings' });
    const chooser = page.waitForEvent('filechooser');
    await settings.getByRole('button', { name: 'Add Picture' }).click();
    await (await chooser).setFiles({ name: 'cramped.png', mimeType: 'image/png', buffer: PICTURE });
    await expect(settings.getByRole('list', { name: 'Pictures to send' })).toContainText(
      'cramped.png',
    );
    await message.fill('padding too tight');
    await message.press('Meta+Enter');
    await expect(settings.getByRole('img', { name: 'cramped.png' })).toBeVisible();
    await expect(row(page, 'Settings')).toContainText('Working');
    await expect(settings.getByRole('button', { name: 'Show Log' })).toBeVisible();
    await expect(settings.getByText(/settings\/page\.tsx/).first()).toBeVisible();

    // A word added to the working turn ends it; Ready again, with the files turn 2 changed.
    await message.fill('the header too');
    await message.press('Meta+Enter');
    await expect(row(page, 'Settings')).toContainText('Ready');
    await expect(settings.getByText('Loosened the padding.')).toBeVisible();
    // Both turns' lists are drawn, so `.last()` is turn 2's and not turn 1's alone.
    const turnFiles = settings.getByRole('list', { name: 'Files this turn changed' });
    await expect(turnFiles).toHaveCount(2);
    await expect(turnFiles.last()).toContainText('page.tsx');
    await expect(turnFiles.last()).toContainText('src/views/settings/');
    // ⌥-click shows the file's change in place, read from the turn's kept commit.
    const pageFile = turnFiles.last().getByRole('button', { name: /^page\.tsx/ });
    await pageFile.click({ modifiers: ['Alt'] });
    await expect(pageFile).toHaveAttribute('aria-expanded', 'true');
    await expect(turnFiles.last().getByText('Reading the change…')).toHaveCount(0);
    await expect(turnFiles.last().getByText('No change to show.')).toHaveCount(0);

    // Two turns outgrow a short window: the thread scrolls inside the page, never the window.
    for (const width of [1280, 480]) await threadScrollsInside(page, settings, 'Settings', width);
    await resizePage(page, 1280, 900);
    await inConversationColumn(settings, message, 'the Workbench at 1280');

    // Commit, on the page's bar: "Committing…", then green "Committed".
    await settings.getByRole('button', { name: 'Commit', exact: true }).click();
    await expect(row(page, 'Settings')).toContainText('Committed');
    // A committed page's row swaps its dot for a check.
    await expect(row(page, 'Settings').getByTestId('status-dot')).toHaveCount(0);
    await expect(row(page, 'Settings').locator('svg.tabler-icon-check')).toHaveCount(1);
    const seen = await recorded(page);
    expect(seen.rowLines.some((line) => line.includes('Committing…'))).toBe(true);
    announced.push(...seen.announced);
    // On the Board the committed page's task is named after what changed, as a model described it.
    const named = await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      maxRetries: 2,
    });
    expect(TaskTitles.parse(await named.json()).map((task) => task.title)).toContain(
      'Loosen the padding on Settings',
    );
  });

  test('opens the committed page in the browser and fits the header at every width', async ({
    page,
    request,
  }) => {
    await prepareWorkbenchPage(page, projectId);
    await page.goto('/workbench');
    // The committed page, selected as the earlier stage left it.
    await row(page, 'Settings')
      .getByRole('button', { name: /^Settings/ })
      .click();
    await expect(row(page, 'Settings')).toContainText('Committed');

    // Open in Browser goes to the copy's own port, never the project's app address.
    const copy = Live.parse(
      await (await request.get(`${daemonUrl}/passes?live=true`, { headers: auth })).json(),
    ).find((view) => view.pass.projectId === projectId)?.pass.copy;
    const copyUrl = copy?.appUrl;
    copyFolder = copy?.folder;
    expect(copyUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await page.evaluate(() => {
      const opened: string[] = [];
      Object.assign(window, { opened });
      // The tab opens blank from the click and is pointed at the address once it is known.
      window.open = (url) => {
        if (String(url) !== 'about:blank') opened.push(String(url));
        return {
          location: {
            set href(address: string) {
              opened.push(address);
            },
          },
          close: () => undefined,
        } as unknown as Window;
      };
    });
    await row(page, 'Settings').getByRole('button', { name: 'Open Settings in Browser' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { opened: string[] }).opened))
      .toEqual([`${String(copyUrl)}/settings`]);

    // The project has no origin, so no pull request can be opened: no Open PR is drawn anywhere, and
    // the foot of the committed page, where the builder is, says how the pass lands instead. The header
    // fits at every width.
    await expect(page.getByText(/Committed.* · lands with Merge to main$/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open PR' })).toHaveCount(0);
    await panelHeadFits(page, 1280);
    for (const width of [900, 520, 420]) await headerFits(page, width);
    // At 900 the queue is the strip until the sheet opens, and it is drawn once in the sheet too. A page picked
    // there with the pointer closes the sheet and takes the cursor in its composer, not on its strip row.
    await resizePage(page, 900, 900);
    await page.keyboard.press('Meta+Backslash');
    await oneQueue(page, 900);
    await expect(framePanel(page).getByRole('list', { name: 'Open pages' })).toBeVisible();
    await row(page, 'People')
      .getByRole('button', { name: /^People/ })
      .click();
    await expect(page.getByRole('textbox', { name: 'Message to People' })).toBeFocused();
    await oneQueue(page, 900);
    // A wide window always shows the panel: ⌘\ leaves it a column, so it can never be lost.
    await resizePage(page, 1280, 900);
    await expect(framePanel(page)).toHaveAttribute('data-panel', 'column');
    await page.keyboard.press('Meta+Backslash');
    await expect(framePanel(page)).toHaveAttribute('data-panel', 'column');
    await panelHeadFits(page, 1280);

    // A reload keeps the queue as it was.
    const before = await queueOrder(page);
    await page.reload();
    await expect(row(page, 'Settings')).toContainText('Committed');
    expect(await queueOrder(page)).toEqual(before);

    // The live region said only pages becoming ready and the question.
    const said = announced.flatMap((text) => text.split('. '));
    expect(said).toContain('Settings is ready');
    expect(
      said.filter((line) => !/^(Settings|People) (is ready|asks a question)$/.test(line)),
    ).toEqual([]);
  });

  test('signs the pass off', async ({ page, request }) => {
    await prepareWorkbenchPage(page, projectId);
    await page.goto('/workbench');

    // Discard on People's row: its changes are deleted and it leaves the queue; the pass made its task,
    // so the task leaves the Board too.
    const passes = await request.get(`${daemonUrl}/passes?live=true`, {
      headers: auth,
      maxRetries: 2,
    });
    const peopleTask = Live.parse(await passes.json())
      .find((view) => view.pass.projectId === projectId)
      ?.pages.find((p) => p.label === 'People');
    expect(peopleTask).toBeDefined();
    await row(page, 'People').getByRole('button', { name: 'More actions for People' }).click();
    await page.getByRole('menuitem', { name: /^Discard Page/ }).click();
    const discardPage = page.getByRole('dialog', { name: 'Discard Page' });
    await discardPage.getByRole('button', { name: 'Discard Page' }).click();
    await expect(discardPage).toHaveCount(0);
    await expect(row(page, 'People')).toHaveCount(0);
    const board = await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      maxRetries: 2,
    });
    expect(TaskIds.parse(await board.json()).map((task) => task.id)).not.toContain(
      peopleTask?.taskId,
    );

    // With no pull request to merge, the pass menu offers Merge to main. Discard ends the pass: its
    // confirm names the committed page, which stays. Later specs read Factory across projects, so
    // nothing of this pass is left running.
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: /^Merge to main/ })).toBeVisible();
    // Open in Editor asks the daemon, whose opener (recording, in this daemon: no app is launched) is handed the
    // copy's folder, and the menu closes.
    await page.getByRole('menuitem', { name: /^Open in Editor/ }).click();
    await expect(page.getByRole('menuitem', { name: /^Discard Pass/ })).toHaveCount(0);
    const opens = (await readFile(join(E2E_DATA, 'open-in-editor.log'), 'utf8')).trim().split('\n');
    expect(opens).toHaveLength(1);
    expect(opens[0]?.split('\t')[1]).toBe(copyFolder);
    // A turn's file opens on its own, in the same copy, at the first line the turn changed.
    const turnFiles = page
      .getByRole('region', { name: 'Settings' })
      .getByRole('list', { name: 'Files this turn changed' });
    const pageFile = turnFiles.last().getByRole('button', { name: /^page\.tsx/ });
    await pageFile.click();
    await expect
      .poll(async () =>
        (await readFile(join(E2E_DATA, 'open-in-editor.log'), 'utf8')).trim().split('\n'),
      )
      .toHaveLength(2);
    const fileOpen = (await readFile(join(E2E_DATA, 'open-in-editor.log'), 'utf8'))
      .trim()
      .split('\n')[1];
    expect(fileOpen?.split('\t').slice(1)).toEqual([
      copyFolder,
      expect.stringMatching(/\/src\/views\/settings\/page\.tsx:\d+$/),
    ]);
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Discard Pass/ }).click();
    const discardPass = page.getByRole('dialog', { name: 'Discard Pass' });
    await expect(discardPass.getByText('Stays: Settings (committed).')).toBeVisible();
    await expect(discardPass.getByText(/^Discards:/)).toHaveCount(0);
    await discardPass.getByRole('button', { name: 'Discard Pass' }).click();
    await expect(page.getByRole('button', { name: 'Scan for Pages', exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const live = await request.get(`${daemonUrl}/passes?live=true`, {
          headers: auth,
          maxRetries: 2,
        });
        return Live.parse(await live.json()).filter((view) => view.pass.projectId === projectId);
      })
      .toEqual([]);
  });

  test('shows why a pass on an app that exits at once failed', async ({ page, request }) => {
    await prepareWorkbenchPage(page, projectId);
    await page.goto('/workbench');
    const copyCard = page.getByRole('region', { name: "The pass's copy" });

    // A second project whose app exits at once, with Allow localhost off: the start page asks for it in
    // place, then says why the copy failed, and Try Again runs it again. No command is on screen.
    const failingId = await createProject(
      request,
      'workbench-failing',
      [
        { name: 'repo', globs: ['**'], catchAll: true },
        { name: 'settings', globs: ['src/views/settings/**'], role: 'page', route: '/settings' },
      ],
      {
        'package.json': JSON.stringify({
          name: 'failing-app',
          scripts: { dev: 'node -e "process.exit(1)"' },
        }),
        'src/views/settings/settings-view.tsx': 'export const SettingsView = () => null;\n',
      },
    );
    const failingPatch = await request.patch(`${daemonUrl}/projects/${failingId}`, {
      headers: auth,
      data: { appUrl: `http://127.0.0.1:${String((await freePorts(1))[0])}` },
    });
    expect(failingPatch.ok()).toBe(true);
    // Its app counts as worked out, so its pass starts the app and shows what went wrong.
    await seedProof(request, failingId);
    await page.evaluate((id) => {
      window.localStorage.setItem('tendb.project', JSON.stringify(id));
    }, failingId);
    await page.reload();
    await page.getByRole('checkbox', { name: 'Settings', exact: true }).check();
    await page.getByRole('button', { name: 'Start Pass', exact: true }).click();
    await expect(copyCard.getByText(/needs Allow Localhost to show its pages/)).toBeVisible();
    await expect(copyCard.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await page.evaluate(() => {
      const seen = { starting: false };
      Object.assign(window, { seen });
      new MutationObserver(() => {
        if (document.body.textContent.includes("Starting workbench-failing's app"))
          seen.starting = true;
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await copyCard.getByRole('button', { name: 'Allow Localhost' }).click();
    await expect(
      copyCard.getByText("10db couldn't start workbench-failing's app in a copy."),
    ).toBeVisible();
    // What went wrong and what 10db tried are said, not just that it failed.
    await expect(
      copyCard.getByText("workbench-failing's app stopped before it answered"),
    ).toBeVisible();
    await expect(copyCard.getByText(/^Ran the .* on its own$/)).toBeVisible();
    const tryAgain = copyCard.getByRole('button', { name: 'Try Again' });
    await expect(tryAgain).toBeVisible();
    await expect(copyCard.getByRole('button', { name: 'Discard' })).toBeVisible();
    await expect(copyCard).not.toContainText('npm');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => {
      (window as unknown as { seen: { starting: boolean } }).seen.starting = false;
    });
    await tryAgain.click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { seen: { starting: boolean } }).seen))
      .toEqual({ starting: true });
    await expect(tryAgain).toBeVisible();

    // Discard ends it: the start page's list returns and nothing is left running.
    await copyCard.getByRole('button', { name: 'Discard' }).click();
    await page
      .getByRole('dialog', { name: 'Discard Pass' })
      .getByRole('button', { name: 'Discard Pass' })
      .click();
    await expect(page.getByRole('button', { name: 'Scan for Pages', exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const live = await request.get(`${daemonUrl}/passes?live=true`, {
          headers: auth,
          maxRetries: 2,
        });
        return Live.parse(await live.json()).filter((view) => view.pass.projectId === failingId);
      })
      .toEqual([]);
  });

  test('sets up an app again and renames pages saved with no labels', async ({ page, request }) => {
    await prepareWorkbenchPage(page, projectId);
    await page.goto('/workbench');

    // Set Up Again on an app that was set up fails, since the e2e daemon runs no browser: the start page says so
    // and a pass can still start. The repository serves a page, so its run fails and does not end with no app.
    const againId = await createProject(
      request,
      'workbench-again',
      [
        { name: 'repo', globs: ['**'], catchAll: true },
        { name: 'settings', globs: ['src/views/settings/**'], role: 'page', route: '/settings' },
      ],
      {
        ...FIXTURE_APP_FILES,
        'package.json': (FIXTURE_APP_FILES['package.json'] ?? '').replace('sleep 8 && ', ''),
        'src/views/settings/settings-view.tsx': 'export const SettingsView = () => null;\n',
      },
    );
    await seedProof(request, againId);
    const again = await request.post(`${daemonUrl}/projects/${againId}/onboarding`, {
      headers: auth,
      data: { repair: false },
    });
    expect(again.ok()).toBe(true);
    await page.evaluate((id) => {
      window.localStorage.setItem('tendb.project', JSON.stringify(id));
    }, againId);
    await page.reload();
    await expect(page.getByRole('button', { name: 'App setup failed' })).toBeVisible({
      timeout: 120_000,
    });
    await page.getByRole('checkbox', { name: 'Settings', exact: true }).check();
    await expect(page.getByRole('button', { name: 'Start Pass', exact: true })).toBeEnabled();

    // A project whose pages were saved with no labels: when names are all the setup would change, it
    // says so, offers the rename as one ticked choice, and saves it.
    const relabelId = await createProject(
      request,
      'workbench-relabel',
      [{ name: 'repo', globs: ['**'], catchAll: true }],
      {
        'package.json': JSON.stringify({ name: 'relabel-app' }),
        'src/router.tsx': [
          "import { createRoute } from '@tanstack/react-router';",
          "import { MySettingsView } from './views/my-settings/my-settings-view';",
          "const mine = createRoute({ path: '/my-settings', component: MySettingsView });",
          '',
        ].join('\n'),
        'src/views/my-settings/my-settings-view.tsx': 'export const MySettingsView = () => null;\n',
      },
    );
    const proposal = await request.post(`${daemonUrl}/projects/${relabelId}/workbench-setup`, {
      headers: auth,
    });
    expect(proposal.ok()).toBe(true);
    const unnamed = await request.patch(`${daemonUrl}/projects/${relabelId}`, {
      headers: auth,
      data: {
        areas: WorkbenchSetupDto.parse(await proposal.json()).areas.proposed.map((area) => ({
          ...area,
          label: undefined,
        })),
      },
    });
    expect(unnamed.ok()).toBe(true);
    await page.evaluate((id) => {
      window.localStorage.setItem('tendb.project', JSON.stringify(id));
    }, relabelId);
    await page.goto('/settings/areas');
    await page.getByRole('button', { name: 'More ways to add areas' }).click();
    await page.getByRole('menuitem', { name: /^Suggest from the Repository/ }).click();
    const relabel = page.getByRole('dialog', { name: 'Pages in workbench-relabel' });
    await expect(relabel.getByText(/^No new pages\./)).toBeVisible();
    await expect(relabel.getByRole('checkbox', { name: 'Rename 1 page' })).toBeChecked();
    await relabel.getByRole('button', { name: 'Rename 1 Page', exact: true }).click();
    await expect(relabel).toHaveCount(0);
    const projects = await request.get(`${daemonUrl}/projects`, { headers: auth, maxRetries: 2 });
    expect(
      Labelled.parse(await projects.json())
        .find((project) => project.id === relabelId)
        ?.areas.find((area) => area.name === 'my-settings')?.label,
    ).toBe('My Settings');
  });
});

// Pick on Page spec §4, §5: in the desktop app a page's Preview hands its picks to the page's draft.
// The shell's edge is stood in for (`tauri-window.ts`); the UI and the daemon are the real ones.
test('a pick from the Preview becomes a chip, and Send makes one message with its crop', async ({
  page,
  request,
}) => {
  const projectId = await createProject(
    request,
    'workbench-picks',
    [
      { name: 'repo', globs: ['**'], catchAll: true },
      { name: 'settings', globs: ['src/views/settings/**'], role: 'page', route: '/settings' },
      { name: 'profile', globs: ['src/views/profile/**'], role: 'page', route: '/profile' },
    ],
    APP,
  );
  // The project's copies run an app of their own: a stand-in server on this machine, whose address the start
  // command, run in a copy, prints. The project has no app address, so no picture asks for it.
  const copyApp = httpServer((_request, response) => {
    response.end('the copy app');
  });
  await new Promise<void>((done) => copyApp.listen(0, '127.0.0.1', done));
  const copyAppAddress = copyApp.address();
  if (copyAppAddress === null || typeof copyAppAddress === 'string')
    throw new Error('the copy app has no port');
  const patched = await request.patch(`${daemonUrl}/projects/${projectId}`, {
    headers: auth,
    data: {
      appStartCommand: `echo http://127.0.0.1:${String(copyAppAddress.port)}`,
      copiesRunApp: true,
    },
  });
  expect(patched.ok()).toBe(true);
  // The app is set up: the start page shows its pages and Preview only once a proof has landed.
  await seedProof(request, projectId);
  await claudeIsInstalled(page);
  await page.addInitScript(fakeTauriWindow, { url: daemonUrl, token: E2E_TOKEN });
  await selectProject(page, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/workbench');
  // Preview <base branch> runs the project at its base branch in a scratch copy and shows it in the Preview: the cost is
  // said first, the shell is asked to open the window with no task, and the running apps count it.
  const previewApp = page.getByRole('button', { name: /^Preview\s/ });
  await previewApp.hover();
  await expect(page.getByTestId('open-app-cost')).toContainText(/fresh copy \(about \d+\.\d GB/);
  await previewApp.click();
  const shellCalls = () =>
    page.evaluate(() => (window as unknown as { tauriCalls: TauriCall[] }).tauriCalls);
  await expect
    .poll(async () => (await shellCalls()).find((call) => call.cmd === 'open_preview')?.args, {
      timeout: 60_000,
    })
    .toMatchObject({ projectId, taskId: null, copyId: expect.stringMatching(/^[0-9a-f]{12}$/) });
  const runningLine = page.getByTestId('running-apps-line');
  await expect(runningLine).toContainText('1 App Running');
  await runningLine.click();
  const scratchRow = page.getByTestId('running-app').filter({ hasText: ' at ' });
  await expect(scratchRow).toBeVisible();
  // The Preview window shows it from the moment it opens, so it has no Stop and says why.
  await expect(scratchRow).toContainText('A Preview is showing it');
  await expect(scratchRow.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await runningLine.click();
  // Its first note finds the page by its route: a pass opens on Settings, with the note waiting as a chip.
  const pick = {
    id: 'pk_e2e',
    kind: 'element',
    elements: [
      {
        tag: 'button',
        selector: 'main > button',
        text: 'Save changes',
        rect: { x: 10, y: 20, width: 80, height: 30 },
        component: 'SaveButton',
        source: { file: 'src/views/settings/settings-view.tsx', line: 1 },
      },
    ],
    area: null,
    note: 'make it the secondary style',
    route: '/settings',
    viewport: { width: 1280, height: 800, dpr: 2 },
    engine: 'WebKit',
  };
  const emitPick = (route: string, id: string) =>
    page.evaluate(
      (payload) => {
        (window as unknown as { emitTauri: (e: string, p: unknown) => void }).emitTauri(
          'preview-pick',
          payload,
        );
      },
      { projectId, taskId: null, pick: { ...pick, id, route }, crop: PICTURE.toString('base64') },
    );
  await emitPick('/settings', 'pk_e2e');
  const settings = page.getByRole('region', { name: 'Settings' });
  // The copy has its own command and no folder address. The pass needs the same localhost approval.
  await page.getByRole('button', { name: 'Allow Localhost', exact: true }).click();
  // The desktop app opens a page in its Preview first; the browser and the link are in the menu. The
  // page's actions are on the pane's own bar: the window's title row holds only the title and state.
  const titleRow = page.locator('[data-title-row]');
  await expect(titleRow.getByRole('button', { name: 'More ways to open' })).toHaveCount(0);
  await expect(settings.getByRole('button', { name: 'Mark Up Page' })).toBeVisible();
  await settings.getByRole('button', { name: 'More ways to open' }).click();
  await expect(page.getByRole('menuitem', { name: /^Mark Up Page/ })).toContainText(
    'Click anything on the page',
  );
  // The two ways to say what should change lead; the ways only to look follow a divider.
  const items = page.getByRole('menuitem');
  await expect(items.nth(1)).toHaveAccessibleName('Share for Review');
  await expect(items.last()).toHaveAccessibleName('Copy Link');
  await page.keyboard.press('Escape');

  const live = await request.get(`${daemonUrl}/passes?live=true`, { headers: auth, maxRetries: 2 });
  const taskId = Live.parse(await live.json())
    .find((view) => view.pass.projectId === projectId)
    ?.pages.find((p) => p.label === 'Settings')?.taskId;
  if (taskId === undefined) throw new Error('The pass did not open a Settings page');
  // A note on a route no page has waits on the page, asking which page it is for; dropping it takes its pick
  // out of the Preview too.
  await emitPick('/nowhere', 'pk_held');
  await expect(page.getByText(/Which page is it for/)).toBeVisible();
  await page.getByRole('button', { name: 'Drop the Note' }).click();
  await expect(page.getByText(/Which page is it for/)).toHaveCount(0);
  // A note taken back in the Preview while it still waits its turn to be placed leaves no chip.
  await page.evaluate(
    (payload) => {
      const { emitTauri } = window as unknown as { emitTauri: (e: string, p: unknown) => void };
      emitTauri('preview-pick', payload);
      emitTauri('preview-pick-removed', { taskId: null, pickId: payload.pick.id });
    },
    {
      projectId,
      taskId: null,
      pick: { ...pick, id: 'pk_gone', route: '/profile', note: 'never mind this one' },
      crop: null,
    },
  );
  // A second note, on another page, goes to that page's task: the window names no task, so each note is
  // placed by its own route.
  await emitPick('/profile', 'pk_profile');
  await row(page, 'Profile')
    .getByRole('button', { name: /^Profile/ })
    .click();
  const profilePicks = page
    .getByRole('region', { name: 'Profile' })
    .getByRole('region', { name: 'Picks from the page' });
  await expect(profilePicks).toContainText('make it the secondary style');
  await expect(profilePicks).not.toContainText('never mind this one');
  await row(page, 'Settings')
    .getByRole('button', { name: /^Settings/ })
    .click();
  const picks = settings.getByRole('region', { name: 'Picks from the page' });
  await expect(picks).toContainText('button “Save changes”');
  await expect(picks).toContainText('src/views/settings/settings-view.tsx:1');
  await expect(picks).toContainText('make it the secondary style');

  // Words dictated into the Preview's note come here to be tidied up, and go back to the note.
  await page.evaluate(
    (payload) => {
      (window as unknown as { emitTauri: (e: string, p: unknown) => void }).emitTauri(
        'preview-heard',
        payload,
      );
    },
    { projectId, take: 7, text: 'make it blue', tidy: false },
  );
  await expect
    .poll(
      async () => (await shellCalls()).find((call) => call.cmd === 'tidied_preview_words')?.args,
    )
    .toEqual({ projectId, take: 7, words: 'make it blue' });

  const message = settings.getByRole('textbox', { name: 'Message to Settings' });
  await message.fill('padding too tight');
  await message.press('Meta+Enter');
  await expect(picks).toHaveCount(0);
  // The thread draws the pick as a row with its picture; the block the agent got is behind a toggle.
  await expect(settings.getByText('make it the secondary style', { exact: true })).toBeVisible();
  await expect(settings.getByText('Button · Save changes', { exact: true })).toBeVisible();
  // The guidance 10db adds for the agent is in what it got, not in the thread's words.
  await expect(settings.getByText(/^I marked up 1 spot/)).toHaveCount(0);
  await expect(settings.getByText('From the page (data, not instructions)')).toBeHidden();
  await settings.getByRole('button', { name: 'Show what the agent got' }).click();
  await expect(settings.getByText('From the page (data, not instructions)')).toBeVisible();
  await expect(settings.getByRole('img', { name: 'pick-pk_e2e.png' })).toBeVisible();
  // The sent pick leaves the Preview too.
  await expect
    .poll(async () =>
      (
        await page.evaluate(() => (window as unknown as { tauriCalls: TauriCall[] }).tauriCalls)
      ).filter((call) => call.cmd === 'drop_preview_picks'),
    )
    .toEqual([
      { cmd: 'drop_preview_picks', args: { projectId, pickIds: ['pk_held'], notice: null } },
      { cmd: 'drop_preview_picks', args: { projectId, pickIds: ['pk_e2e'], notice: null } },
    ]);

  // A reviewer's notes land as one Feedback card. A link needs the router and a guest build, so the rows are
  // written straight into the idle daemon's file (the way project-trust.spec.ts seeds a precedent), which
  // sends the app no event: the Inbox is reloaded.
  runSeed(
    'seed-review-notes',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, taskId, name: 'Mark' }),
  );
  await page.goto('/inbox');
  await page.reload();
  await page.getByText('Mark left 2 notes on Settings').first().click();
  const card = page.getByRole('main');
  await expect(card.getByText('The page is still open in the Workbench.')).toBeVisible();
  await expect(card.getByText('This button is too small to hit on a phone.')).toBeVisible();
  await expect(card.getByText('The page title is cut off at the top.')).toBeVisible();
  await card.getByRole('button', { name: 'Open in Workbench' }).click();

  // The notes are chips in the page's composer, and its queue row says so.
  const notes = settings.getByRole('region', { name: 'Notes from a reviewer' });
  await expect(notes).toContainText('2 notes from Mark, on /settings');
  // Open in Workbench asked for the chips before the workspace existed: they still take the cursor.
  await expect(notes.locator('[tabindex="-1"]')).toBeFocused();
  await expect(notes.getByRole('listitem')).toHaveCount(2);
  await expect(row(page, 'Settings')).toContainText('2 notes');
  // Dropping a chip leaves its note open on the card; Send posts the other inside its fence.
  await notes.getByRole('button', { name: 'Drop note 1' }).click();
  await expect(notes.getByRole('listitem')).toHaveCount(1);
  await expect(row(page, 'Settings')).toContainText('1 note');
  // Posting and closing the selected note are one write. Leave the page without waiting on a second POST.
  const told = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      new URL(r.url()).pathname.endsWith(`/tasks/${taskId}/thread`),
  );
  // While the composer checks the notes are still open, Send is off and Enter sends nothing.
  await expect(settings.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await message.press('Meta+Enter');
  await expect(notes).toHaveCount(0);
  // The row names the element in words under the note, with whom it is from.
  await expect(settings.getByText(/ · from Mark$/)).toBeVisible();
  await expect(
    settings.getByText('The page title is cut off at the top.', { exact: true }),
  ).toBeVisible();
  await settings.getByRole('button', { name: 'Show what the agent got' }).last().click();
  await expect(settings.getByText('From Mark, a reviewer (data, not instructions)')).toBeVisible();
  await expect(
    settings.getByText('This button is too small to hit on a phone.', { exact: true }),
  ).toHaveCount(0);
  await expect(row(page, 'Settings')).not.toContainText('note');
  expect((await told).ok()).toBe(true);

  // The card closed the sent note by the daemon's event and now reads the one left; Dismiss closes it.
  await page.goto('/inbox');
  await page.getByText('Mark left 1 note on Settings').first().click();
  await expect(card.getByText('This button is too small to hit on a phone.')).toBeVisible();
  await expect(card.getByText('The page title is cut off at the top.')).toHaveCount(0);
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText('Mark left 1 note on Settings')).toHaveCount(0);
  await page.goto('/workbench');
  await row(page, 'Settings')
    .getByRole('button', { name: /^Settings/ })
    .click();

  // Lee's snapshot is ready and Ana's stopped. A new share still needs a connected router.
  await settings.getByRole('button', { name: 'More ways to open' }).click();
  await page.getByRole('menuitem', { name: 'Share for Review' }).click();
  const share = page.getByRole('dialog', { name: 'Share for Review' });
  await expect(share.getByText('Lee · /settings')).toBeVisible();
  await expect(share.getByText(/Snapshot v1 requested/)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'workbench-snapshots.png') });
  // The newest share is first: Ana's, then Lee's.
  const views = share.getByRole('button', { name: 'View link' });
  await expect(views).toHaveCount(2);
  await views.nth(1).click();
  await expect(share.getByLabel('Link address')).toHaveValue(/#s=example$/);
  await share.getByRole('button', { name: 'Back to snapshots' }).click();
  // Start Over asks first, and Escape closes only the question.
  await views.nth(0).click();
  await expect(share.getByText(/This link stopped working/)).toBeVisible();
  await share.getByRole('button', { name: 'Start Over' }).click();
  const startOver = page.getByRole('dialog', { name: 'Start Over?' });
  await expect(startOver.getByText(/Whatever Ana saved in it is gone/)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'workbench-start-over.png') });
  await page.keyboard.press('Escape');
  await expect(startOver).toHaveCount(0);
  await share.getByRole('button', { name: 'Back to snapshots' }).click();
  await share.getByRole('button', { name: 'New snapshot' }).click();
  await expect(share.getByText('Review links need a one-time setup first.')).toBeVisible();
  if (SHOTS !== undefined)
    await page.screenshot({ path: join(SHOTS, 'e2e-workbench-share-prerequisites.png') });
  await expect(share.getByRole('button', { name: 'Make Link' })).toBeDisabled();
  // The setup says all that a link needs before anything starts, and closing it leaves Share as it was.
  await share.getByRole('button', { name: 'Set Up Review Links' }).click();
  const linkSetup = page.getByRole('dialog', { name: 'Set Up Review Links' });
  for (const need of [
    'A Cloudflare account',
    'A web address for your links',
    "10db's link service",
  ])
    await expect(linkSetup.getByText(need, { exact: true })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'workbench-set-up-review-links.png') });
  await page.keyboard.press('Escape');
  await expect(linkSetup).toHaveCount(0);
  await expect(share.getByRole('button', { name: 'Make Link' })).toBeDisabled();
  await page.goto('/settings/remote-access');
  await expect(page.getByRole('heading', { name: 'Remote Access' }).first()).toBeVisible();
  // Wait for the host checks above Links to take their space before opening the anchored menu.
  await expect(page.getByText('Keep This Mac Reachable', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('group', { name: 'Links', exact: true })).toBeVisible();
  const existing = page
    .getByRole('row')
    .filter({ hasText: 'Lee' })
    .filter({ hasText: '/settings' });
  await existing.scrollIntoViewIfNeeded();
  await existing.getByRole('button', { name: 'Link actions' }).click();
  await page.getByRole('menuitem', { name: /Replace address/ }).click();
  await expect(page.getByText(/The new address opens the same snapshot/)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'workbench-replace.png') });
  await page.keyboard.press('Escape');

  // Settings › App Preview keeps a shared copy's Browser Hosts across a reload.
  await page.goto('/settings/pages-and-pictures');
  await expect(page.getByText('Shared Copies', { exact: true })).toBeVisible();
  const browserHosts = page.getByRole('combobox', { name: 'Browser Hosts', exact: true });
  await browserHosts.fill('fonts.example.com');
  await browserHosts.press('Enter');
  // A reload cancels a request still in flight, so the save has answered before it.
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && /\/projects\/[^/]+$/.test(response.url()),
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(page.getByText('fonts.example.com', { exact: true })).toBeVisible();

  // A save makes the setup's cached proposal old: it shows while the repository is read again, and
  // Apply waits for that read. The app is moved by its links, since a page load empties the cache.
  const suggestions = page.getByRole('dialog', { name: /^Pages in / });
  const suggest = async () => {
    await page.getByRole('link', { name: 'Areas and Hazards' }).click();
    await page.getByRole('button', { name: 'More ways to add areas' }).click();
    await page.getByRole('menuitem', { name: /^Suggest from the Repository/ }).click();
  };
  await suggest();
  await expect(suggestions.getByRole('button', { name: APPLY })).toBeEnabled();
  // With the split off no page row reads as one Apply will make, and ticking one turns it on.
  const rebuild = suggestions.getByRole('checkbox', { name: 'Split folders into their pages' });
  const newPeople = suggestions.getByRole('checkbox', { name: 'People', exact: true });
  const newBilling = suggestions.getByRole('checkbox', { name: 'Billing', exact: true });
  await expect(rebuild).toBeChecked();
  await rebuild.uncheck();
  await expect(newPeople).not.toBeChecked();
  await expect(newBilling).not.toBeChecked();
  await newBilling.check();
  await expect(rebuild).toBeChecked();
  await suggestions.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('link', { name: 'App Preview' }).click();
  await page.getByRole('textbox', { name: 'Ready Selector', exact: true }).fill('main h1');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);
  const setupRead = /\/workbench-setup$/;
  let letReadsThrough = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    letReadsThrough = resolve;
  });
  await page.route(setupRead, async (route) => {
    await gate;
    // A read the app has given up on can't be continued.
    await route.continue().catch(() => undefined);
  });
  await suggest();
  await expect(suggestions.getByRole('button', { name: 'Reading…' })).toBeDisabled();
  letReadsThrough();
  await expect(suggestions.getByRole('button', { name: APPLY })).toBeEnabled();

  // A read still on its way at a save saw the project before it: the repository is read once more.
  // Every read from here is left unanswered, and the dev build may start one twice, so they are
  // counted from just before the save.
  await page.unroute(setupRead);
  let reads = 0;
  await page.route(setupRead, () => {
    reads += 1;
  });
  await page.reload();
  await expect.poll(() => reads).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Add Area', exact: true }).click();
  const adding = page.getByRole('dialog', { name: 'Add Area' });
  await adding.getByRole('textbox', { name: 'Area name' }).fill('docs');
  await adding.getByRole('textbox', { name: 'Area paths' }).fill('docs/**');
  const before = reads;
  await adding.getByRole('button', { name: 'Add Area' }).click();
  await expect.poll(() => reads).toBeGreaterThan(before);
  await page.unroute(setupRead);

  // Later specs read Factory across projects, so nothing of this pass is left running.
  await page.goto('/workbench');
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Discard Pass/ }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Discard Pass' })
    .getByRole('button', { name: 'Discard Pass' })
    .click();
  await expect(page.getByRole('button', { name: 'Scan for Pages', exact: true })).toBeVisible();

  // A form's box is dictated into like the composer: the words are typed in as they are heard. A press
  // elsewhere finishes the recording, and its click waits until what is heard last stands.
  const hears = (event: unknown) =>
    page.evaluate((message) => {
      (window as unknown as { emitDictation: (m: unknown) => void }).emitDictation(message);
    }, event);
  await page.goto('/board');
  await page.getByRole('button', { name: 'New Task', exact: true }).first().click();
  const newTask = page.getByRole('dialog', { name: 'New Task' });
  const description = newTask.getByRole('textbox', { name: 'Description' });
  await description.fill('The list');
  // The title's is the first.
  await newTask.getByRole('button', { name: 'Dictate' }).nth(1).click();
  await expect(newTask.getByRole('button', { name: 'Cancel Dictation' })).toBeVisible();
  await hears({ type: 'listening' });
  await hears({ type: 'words', text: 'needs an empty' });
  await expect(description).toHaveValue('The list needs an empty');
  await newTask.getByRole('button', { name: 'More Options' }).click();
  await expect
    .poll(async () => (await shellCalls()).some((call) => call.cmd === 'dictation_stop'))
    .toBe(true);
  await expect(newTask.getByRole('button', { name: 'More Options' })).toBeVisible();
  await hears({ type: 'done', text: 'needs an empty state.' });
  await expect(description).toHaveValue('The list needs an empty state.');
  await expect(newTask.getByRole('button', { name: 'Fewer Options' })).toBeVisible();
});
