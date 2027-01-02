import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { z } from 'zod';
import { editTask, openBriefRow } from './open-brief-row';
import { E2E_DATA, E2E_REPO } from './paths';
import { runSeed } from './run-seed';
import { daemonUrl } from './daemon-url';
import { expectAccessible } from './expect-accessible';
import { test } from './routed-test';
import { selectProject } from './select-project';
import { gitEnv } from './isolated-git-env';
import { auth } from './shape-project';

const Runs = z.array(z.object({ id: z.string(), taskTitle: z.string() }));
const Changes = z.object({ commits: z.array(z.string()) });
const Capacity = z.object({ gateSlots: z.number() });
const YourWatchpoints = z.array(
  z.looseObject({ key: z.string(), loudness: z.string(), cardOnlyOnRisky: z.boolean().optional() }),
);
const ProjectEntries = z.object({
  entries: z.array(z.looseObject({ key: z.string(), off: z.literal(true).optional() })),
});
const Batches = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    state: z.string(),
    baseBranch: z.string(),
    gateExitCode: z.number().nullable(),
    gateLogPath: z.string().nullable(),
    worktreePath: z.string().nullable(),
  }),
);

const ActiveRuns = z.array(
  z.looseObject({
    id: z.string(),
    projectId: z.string(),
    taskTitle: z.string(),
    pulledAt: z.string().nullable(),
    notice: z.looseObject({ line: z.string() }).nullable(),
  }),
);
const activeRuns = async (request: APIRequestContext) =>
  ActiveRuns.parse(
    await (await request.get(`${daemonUrl}/workstreams?active=true`, { headers: auth })).json(),
  );
const batches = async (request: APIRequestContext, projectId: string) =>
  Batches.parse(
    await (
      await request.get(`${daemonUrl}/projects/${projectId}/batches`, { headers: auth })
    ).json(),
  );

const TASK = 'Write the greeting';
const OTHER = 'Tidy the readme';
const COPY_TASK = 'Add the farewell';
const QUESTION = 'Which greeting?';
/** A criterion only the builder can try: it becomes a QA checklist step once the change lands. */
const DEVICE_CRITERION = 'On your device: the greeting shows Hello';
const DEVICE_STEP = /the greeting shows Hello/;
type View = 'Board' | 'Factory' | 'Inbox' | 'Knowledge' | 'Settings';

/** The Board draws no title, so its link in the rail marks it as the open view. */
async function expectView(page: Page, view: View): Promise<void> {
  if (view === 'Board') {
    await expect(page.getByRole('link', { name: 'Board', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    return;
  }
  if (view === 'Settings') {
    // Settings lists its sections in the panel beside the rail.
    await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
    return;
  }
  if (view === 'Inbox') {
    // The Inbox's panel head says Inbox; its title names the list it shows.
    await expect(page.getByRole('region', { name: 'Inbox panel' })).toBeVisible();
    return;
  }
  await expect(page.getByRole('heading', { name: view, level: 1 })).toBeVisible();
  // Axe must not scan a list that is still loading.
  if (view === 'Knowledge') await expect(page.getByLabel(/^Loading /)).toHaveCount(0);
}

/** Settings shows one scope at a time; the builder picks it in the panel's switch. */
async function chooseScope(page: Page, scope: 'This Project' | 'All Projects'): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Settings scope' }).getByText(scope).click();
}

async function open(page: Page, view: View): Promise<void> {
  await page
    // Exact: the Settings panel's "Settings sections" holds links such as Board Columns.
    .getByRole('navigation', { name: 'Sections', exact: true })
    // A count or the Factory's status dot follows the name.
    .getByRole('link', { name: new RegExp(`^${view}(\\s|$)`) })
    .click();
  await expectView(page, view);
}

/**
 * Visible with none of its text clipped; a line clamp leaves the rest in the DOM, out of sight.
 * The pixel of slack allows for rounding, far less than a clipped line.
 */
async function expectFullyShown(text: Locator): Promise<void> {
  await expect(text).toBeVisible();
  const clipped = await text.evaluate(
    (element) =>
      element.scrollHeight > element.clientHeight + 1 ||
      element.scrollWidth > element.clientWidth + 1,
  );
  expect(clipped).toBe(false);
}

/** The daemon's answer to a card's move. */
function moveAnswer(response: Response): boolean {
  return (
    response.request().method() === 'POST' &&
    /\/tasks\/[^/]+\/move$/.test(new URL(response.url()).pathname)
  );
}

/**
 * Opens a row's Actions menu and chooses an item. Opening a menu shows one menu: an earlier row's menu
 * that is still in the page, or a second one for the same row, fails here at once, naming what is
 * there, instead of as a strict-mode error on whichever item the test happens to look for next.
 */
async function chooseAction(page: Page, actions: Locator, item: string): Promise<void> {
  await actions.click();
  const menuitem = page.getByRole('menuitem', { name: item });
  await expect(menuitem).toBeVisible();
  // Counted once, not retried: a menu that is still leaving the page must fail this, not pass it late.
  const menus = await page.getByRole('menu').count();
  const items = await page.getByRole('menuitem', { name: item }).count();
  expect({ menus, [item]: items }).toEqual({ menus: 1, [item]: 1 });
  await menuitem.click();
}

/**
 * Holds the account's identity check until `release`, so the line shown while it runs can be read, and adds
 * a group to the answer, which the fake agent reports none of. `release` ends with the check answered.
 */
async function holdIdentityCheck(page: Page): Promise<{ release: () => Promise<void> }> {
  const identity = /\/accounts\/[^/]+\/identity$/;
  const held = Promise.withResolvers<undefined>();
  await page.route(identity, async (route) => {
    await held.promise;
    const response = await route.fetch({ maxRetries: 2 });
    const body = z.looseObject({ accountId: z.string() }).parse(await response.json());
    await route.fulfill({ response, json: { ...body, organization: 'Acme' } });
  });
  return {
    async release() {
      const answered = page.waitForResponse(identity);
      held.resolve(undefined);
      await answered;
      await page.unroute(identity);
    },
  };
}

test.describe.configure({ mode: 'serial' });

// The `e2e` project the first test makes; every test after it opens on it.
let loopProjectId = '';

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: E2E_REPO, env: gitEnv, encoding: 'utf8' }).trim();

/** Opens the project's row in Factory, expanded, and returns its region. */
async function openProject(page: Page): Promise<Locator> {
  await open(page, 'Factory');
  const row = page.getByRole('button', { name: /^e2e / });
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  return page.getByRole('region', { name: /^e2e / });
}

// The copy task's stand-in app: made here and listening from the test that starts it, closed by the test
// that opens it, which runs after it.
const copyApp = createServer((_request, response) => {
  response.end('the copy app');
});
let copyAppUrl = '';
// The copy's gate waits for this file, so the copy stands until the test has looked at it.
const gateRelease = resolve(E2E_DATA, 'copy-gate.release');

// The journey from a task to verified done runs as stages in order, each beginning on a fresh page where the
// one before ended (or reloaded); the state a stage leaves is in the daemon, and a stage opens it from there.
test('creates tasks, attaches a file, and orders the cards from the keyboard', async ({
  page,
  request,
}) => {
  // The window opens on the first run while there is no project (first-run.spec.ts covers it), so
  // the project on the disposable repo is created through the API before the page loads.
  const created = await request.post(`${daemonUrl}/projects`, {
    headers: auth,
    data: {
      name: 'e2e',
      repoPath: E2E_REPO,
      // The run commits on a lane branch of its own and lands on the base only once this has passed.
      gateCommand:
        "test -f src/greeting/hello.txt && git log --format=%s --branches='10db/lane/*' | grep -qx 'Add the greeting'",
      // The area covers the eval file too: the run's agent lowers its bar.
      areas: [
        { name: 'greeting', globs: ['src/greeting/**', 'evals/**'] },
        // The copy task's page: Try It needs one.
        { name: 'farewell', globs: ['src/farewell/**'], role: 'page', route: '/farewell' },
      ],
      handoffPct: 40,
      nudgePct: 50,
      delivery: 'local',
      workspaceMode: 'shared',
    },
  });
  expect(created.ok()).toBe(true);
  const projectId = z.object({ id: z.string() }).parse(await created.json()).id;
  // The builder watches the greeting folder in this project and asks to look at it; the fake agent writes a file there.
  const watched = await request.put(`${daemonUrl}/projects/${projectId}/watchpoints`, {
    headers: auth,
    data: [
      {
        key: 'greetings',
        label: 'Greetings',
        why: 'What users read first.',
        globs: ['src/greeting/**'],
        guidance: 'Check the wording is friendly.',
        loudness: 'show',
      },
      {
        key: 'greeting-check',
        label: 'Greeting Check',
        why: 'A second pair of eyes on the greeting.',
        globs: ['src/greeting/**'],
        guidance: 'Check the file only adds a greeting.',
        loudness: 'review',
      },
      {
        // The scripted reviewer on the fake adapter doubts this watch's hit (`SCRIPTED_DOUBT_LABEL`).
        key: 'greeting-doubt',
        label: 'Greeting Doubt',
        why: 'A reviewer that is unsure says so in Updates.',
        globs: ['src/greeting/**'],
        guidance: 'Check the wording is friendly.',
        loudness: 'review',
      },
      {
        key: 'evals',
        label: 'Evals',
        why: 'A lowered bar hides a regression.',
        globs: ['**/evals/**'],
        guidance: '',
        loudness: 'show',
      },
    ],
  });
  expect(watched.ok()).toBe(true);
  // The project's evals as an assessment records them: one suite covering the greeting folder (snapshotted as
  // the run starts, and nothing has run it since) and one defined by evals/gate.py, so a run that changes
  // that file is read as an eval change.
  const recorded = await request.put(`${daemonUrl}/projects/${projectId}/evals/manifest`, {
    headers: auth,
    data: {
      suites: [
        {
          key: 'greeting.tone',
          label: 'Greeting tone',
          coveredPaths: ['src/greeting/**'],
          liveCommand: 'make eval-greeting',
        },
        { key: 'gate', definitionPaths: ['evals/gate.py'] },
      ],
      gaps: [],
    },
  });
  expect(recorded.ok()).toBe(true);
  loopProjectId = projectId;
  await selectProject(page, projectId);
  await page.goto('/board');

  // A new project starts with an Icebox column for parked work. While it is empty it is folded to a rail.
  await expect(page.getByRole('group', { name: 'Icebox, collapsed' })).toBeVisible();

  // Create two tasks. The form asks for no area, and 10db gives the first the project's only one. The first
  // never runs. The second is made through the API so that it carries a Linear link, whose issue the reporter
  // then writes to once the task is done.
  await page.getByRole('button', { name: 'New Task' }).click();
  const taskDialog = page.getByRole('dialog', { name: 'New Task' });
  // The modal's focus trap moves focus when it opens; typing before it settles would land in the wrong place.
  await expect(taskDialog.getByLabel('Title', { exact: true })).toBeFocused();
  await taskDialog.getByLabel('Title', { exact: true }).fill(OTHER);
  await taskDialog
    .getByLabel('Acceptance Criteria', { exact: true })
    .fill('src/greeting/hello.txt exists');
  // The form sets a model and an effort for the task, Fable offered by the project's Claude plan account, and
  // the drawer shows the saved choices. Most tasks leave both to 10db, so they are folded.
  await taskDialog.getByRole('button', { name: 'More Options' }).click();
  await taskDialog.getByLabel('Model', { exact: true }).click();
  await page.getByRole('option', { name: 'Claude Fable 5.1', exact: true }).click();
  await taskDialog.getByLabel('Effort', { exact: true }).click();
  await page.getByRole('option', { name: 'High', exact: true }).click();
  await taskDialog.getByRole('button', { name: 'Create Task' }).click();
  await expect(taskDialog).toBeHidden();
  // Creating a task opens its drawer, since the card lands at the foot of its column.
  const createdDrawer = page.getByRole('dialog', { name: 'Task' });
  await expect(createdDrawer.getByText(OTHER, { exact: true }).first()).toBeVisible();
  // The model and effort are fields of its form, which the drawer's menu opens.
  await editTask(createdDrawer);
  await expect(createdDrawer.getByLabel('Model', { exact: true })).toHaveValue('Claude Fable 5.1');
  await expect(createdDrawer.getByLabel('Effort', { exact: true })).toHaveValue('High');
  await page.keyboard.press('Escape');
  await expect(createdDrawer).toBeHidden();
  const linked = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: {
      title: TASK,
      acceptanceCriteria: ['src/greeting/hello.txt exists', DEVICE_CRITERION],
      areas: ['greeting'],
      external: {
        kind: 'linear',
        id: 'AMP-7',
        issueId: 'e2e-linear-issue-1',
        url: 'https://linear.app/ampsio/issue/AMP-7',
      },
    },
  });
  expect(linked.ok()).toBe(true);

  // Reorder with the keyboard, and check that it persisted.
  const ready = page.getByRole('list', { name: 'Ready tasks' });
  await expect(ready.getByRole('listitem')).toHaveCount(2);
  await expect(ready.getByRole('listitem').nth(0)).toHaveAccessibleName(OTHER);
  await expect(ready.getByRole('button', { name: OTHER, exact: true })).toHaveAccessibleDescription(
    /Areas: greeting/,
  );
  // The Board's search narrows every column to the cards whose title matches; Escape shows the full board.
  const boardSearch = page.getByRole('textbox', { name: 'Search Tasks' });
  await boardSearch.fill(OTHER.toUpperCase());
  await expect(ready.getByRole('listitem')).toHaveCount(1);
  await expect(ready.getByRole('listitem').nth(0)).toHaveAccessibleName(OTHER);
  await boardSearch.press('Escape');
  await expect(boardSearch).toHaveValue('');
  await expect(ready.getByRole('listitem')).toHaveCount(2);
  // A task is linked, so the project works from Linear: the drawer of the task without an issue says so.
  await ready.getByRole('button', { name: OTHER, exact: true }).click();
  const otherDrawer = page.getByRole('dialog', { name: 'Task' });
  await expect(otherDrawer.getByRole('button', { name: /^Linear/ })).toContainText('Not linked');
  // A file handed to the task from its drawer is kept: its chip names it. A file holding a key is refused in
  // the daemon's words and leaves no chip. A file given over the Brief turns the drawer to its Files.
  const attached = otherDrawer.getByRole('list', { name: 'Attached files' });
  await page.getByLabel('Choose files to attach', { exact: true }).setInputFiles({
    name: 'greeting-spec.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Greeting spec\nSay hello first.\n'),
  });
  await expect(otherDrawer.getByRole('tab', { name: 'Files' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(attached.getByRole('button', { name: 'Remove greeting-spec.md' })).toBeVisible();
  await page.getByLabel('Choose files to attach', { exact: true }).setInputFiles({
    name: 'keys.env',
    mimeType: 'text/plain',
    // Put together here so that no scanner reads this file as holding a key.
    buffer: Buffer.from(`aws_key = ${['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('')}\n`),
  });
  await expect(
    otherDrawer.getByText(/keys\.env looks like it holds a secret .* so 10db kept nothing/),
  ).toBeVisible();
  await expect(attached.getByRole('listitem')).toHaveCount(1);
  await otherDrawer.getByRole('tab', { name: 'Brief' }).click();
  await openBriefRow(otherDrawer, 'Linear');
  await expect(otherDrawer.getByRole('button', { name: 'Find Issue' })).toBeVisible();
  await expect(otherDrawer.getByRole('button', { name: 'Link', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(otherDrawer).toBeHidden();
  // The whole card is the drag handle: focus it, pick it up with Space, move, drop with Space.
  const card = ready.getByRole('button', { name: TASK, exact: true });
  await card.focus();
  await expect(card).toBeFocused();
  // The pick-up is handled on the card itself, not by the sensor's timed listener, so it is sent once.
  await page.keyboard.press('Space');
  await expect(ready.getByRole('listitem').nth(1)).toHaveCSS('opacity', '0.3');
  // The drop targets are measured after the pick-up renders; the card is announced over itself once
  // they are.
  await expect(
    page.getByRole('status').filter({ hasText: `${TASK} is over ${TASK}.` }),
  ).toHaveCount(1);
  // dnd-kit's sensor listens for the move and drop keys only from a timer the pick-up starts, so a key
  // sent before the timer fires is lost. Each such key is sent again until its effect shows.
  await expect(async () => {
    await page.keyboard.press('ArrowUp');
    await expect(
      page.getByRole('status').filter({ hasText: `${TASK} is over ${OTHER}.` }),
    ).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  // A drop shows as the card turning solid. Space on a card that has dropped would pick it up again, so
  // the drop is sent again only while the card is still faded.
  const inFlight = ready.getByRole('listitem', { name: TASK, exact: true });
  // The card moves before the daemon has the move, and a reload cancels a request still on its way, so
  // the reload waits for the daemon's answer.
  const dropped = page.waitForResponse(moveAnswer);
  await expect(async () => {
    await page.keyboard.press('Space');
    await expect(inFlight).toHaveCSS('opacity', '1', { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(ready.getByRole('listitem').nth(0)).toHaveAccessibleName(TASK);
  expect((await dropped).ok()).toBe(true);
});

test('keeps the order on a fresh page, parks a task, and runs a batch to Done with its Linear updates', async ({
  page,
  request,
}) => {
  // A page opened on the project reads the order back from the daemon, as a reload does.
  await selectProject(page, loopProjectId);
  await page.goto('/board');
  await expect(
    page.getByRole('list', { name: 'Ready tasks' }).getByRole('listitem').nth(0),
  ).toHaveAccessibleName(TASK);

  // Enter ends a keyboard drag without also opening the card's details.
  const reloaded = page
    .getByRole('list', { name: 'Ready tasks' })
    .getByRole('button', { name: TASK, exact: true });
  await reloaded.focus();
  await page.keyboard.press('Space');
  // The card in flight is faded in its list; it is solid again once dropped.
  const slot = page.getByRole('list', { name: 'Ready tasks' }).getByRole('listitem').first();
  await expect(slot).toHaveCSS('opacity', '0.3');
  // Enter opens the card only when no drag is under way, so an Enter sent again while the card is still
  // faded ends the drag and leaves its details closed.
  await expect(async () => {
    await page.keyboard.press('Enter');
    await expect(slot).toHaveCSS('opacity', '1', { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: 'Task' })).toBeHidden();

  // Park the other task from its menu and plan it again; parking survives a reload.
  const iceboxList = page.getByRole('list', { name: 'Icebox tasks' });
  await page.getByRole('button', { name: `Actions for ${OTHER}` }).click();
  const parked = page.waitForResponse(moveAnswer);
  await page.getByRole('menuitem', { name: 'Move to Icebox' }).click();
  expect((await parked).ok()).toBe(true);
  // Parked work starts folded away; opened, the Icebox stays open over a reload.
  await page.getByRole('button', { name: 'Expand Icebox' }).click();
  await expect(iceboxList.getByRole('listitem', { name: OTHER })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('list', { name: 'Icebox tasks' }).getByRole('listitem', { name: OTHER }),
  ).toBeVisible();
  await page.getByRole('button', { name: `Actions for ${OTHER}` }).click();
  await page.getByRole('menuitem', { name: 'Move to Ready' }).click();
  await expect(
    page.getByRole('list', { name: 'Ready tasks' }).getByRole('listitem', { name: OTHER }),
  ).toBeVisible();

  // Start through the batch sheet. The project delivers locally, so it starts each ticked task.
  await page.getByRole('button', { name: 'More board actions' }).click();
  await page.getByRole('menuitem', { name: /Start Ready Tasks/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Start a Batch' });
  // Planning the other task put it at the top of Ready, so board order proposes it. Both claim the
  // only area, so the picker leaves this task out and says why.
  await expect(sheet.getByRole('checkbox', { name: OTHER })).toBeChecked();
  await expect(sheet.getByRole('checkbox', { name: TASK })).not.toBeChecked();
  await expect(
    sheet.getByText(`Area greeting is shared with ${OTHER}, picked before it`),
  ).toBeVisible();
  await expect(sheet.getByRole('table', { name: `Steps for ${TASK}` })).toBeVisible();
  // Both tasks work in Your folder, which takes one task at a time. The first (the picker puts the other
  // task first) hangs in the fake adapter, so the second's wait on the folder is steady: its Board card and
  // the daemon both name whose turn it is. Stopping the first frees the folder and the second runs.
  await sheet.getByRole('checkbox', { name: TASK }).check();
  await sheet.getByRole('button', { name: 'Start 2 tasks' }).click();
  await expect(sheet).toBeHidden();
  const waitLine = `Waits for ${OTHER} in Your Folder`;
  await expect
    .poll(async () => (await activeRuns(request)).find((w) => w.taskTitle === TASK)?.notice?.line)
    .toBe(waitLine);
  await expect(
    page.getByRole('listitem', { name: TASK }).getByText(waitLine, { exact: true }),
  ).toBeVisible();
  // Held, the waiting task needs the builder, and its card says it is on hold.
  await page.getByRole('button', { name: `Actions for ${TASK}` }).click();
  await page.getByRole('menuitem', { name: 'Hold', exact: true }).click();
  const blocked = page
    .getByRole('list', { name: 'Needs you tasks' })
    .getByRole('listitem', { name: TASK });
  await expect(blocked).toContainText('On hold');
  await page.getByRole('button', { name: `Actions for ${TASK}` }).click();
  await page.getByRole('menuitem', { name: 'Start', exact: true }).click();
  await expect(blocked).toHaveCount(0);
  const first = (await activeRuns(request)).find((w) => w.taskTitle === OTHER);
  expect(first).toBeDefined();
  await request.post(`${daemonUrl}/workstreams/${first?.id ?? ''}/cancel`, {
    headers: auth,
  });

  // The work went on, committed, passed 10db's gate and is DONE.
  await open(page, 'Board');
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: TASK }),
  ).toBeVisible();
  // Its column is the last, under where the drawer opens, so opening it slides the board until its card is clear.
  const doneCard = page
    .getByRole('list', { name: 'Done tasks' })
    .getByRole('button', { name: TASK, exact: true });
  await doneCard.click();
  const besideBoard = page.getByRole('dialog', { name: 'Task' });
  await expect(besideBoard).toBeVisible();
  await expect
    .poll(async () => {
      const [card, drawer] = [await doneCard.boundingBox(), await besideBoard.boundingBox()];
      return card !== null && drawer !== null && card.x + card.width <= drawer.x;
    })
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(besideBoard).toBeHidden();
  // The Board carries no figures; Factory's Metrics holds them. A figure opens the list behind it, and a task
  // opened from the list closes back to it. The e2e daemon runs with the judge off, so acceptance isn't checking
  // and the page says why.
  await expect(page.getByText(/last 7 days/)).toHaveCount(0);
  await open(page, 'Factory');
  await page
    .getByRole('tablist', { name: 'Factory view' })
    .getByRole('tab', { name: 'Metrics' })
    .click();
  await expect(
    page.getByText("Acceptance isn't checking: no account can answer decisions"),
  ).toBeVisible();
  await page.getByRole('button', { name: /tasks? finished/ }).click();
  const finished = page.getByRole('dialog', { name: 'Finished Tasks' });
  await finished.getByRole('button', { name: TASK }).click();
  const fromMetrics = page.getByRole('dialog', { name: 'Task', exact: true });
  await expect(fromMetrics).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(fromMetrics).toBeHidden();
  await expect(finished).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(finished).toBeHidden();
  await page
    .getByRole('tablist', { name: 'Factory view' })
    .getByRole('tab', { name: 'Live' })
    .click();
  // Factory shows each project as a row with its bar, whose verdict is the row's name; the finished task is
  // under the project's merged today, and with no goals anywhere the project holds no goal list.
  await open(page, 'Factory');
  const projectRow = page.getByRole('button', { name: /^e2e / });
  await expect(projectRow).toHaveAccessibleName(/1 merged today/);
  if ((await projectRow.getAttribute('aria-expanded')) !== 'true') await projectRow.click();
  const project = page.getByRole('region', { name: /^e2e / });
  await expect(project.getByRole('group', { name: /goals$/ })).toHaveCount(0);
  await project.getByRole('button', { name: /merged today/ }).click();
  // A line opens its task's drawer over Factory, and the link keeps it.
  await project
    .getByRole('button', { name: new RegExp(TASK) })
    .first()
    .click();
  const taskDrawer = page.getByRole('dialog', { name: 'Task' });
  await expect(taskDrawer).toBeVisible();
  await expect(page).toHaveURL(/\/factory\?.*task=/);
  // With no judge set up every promise is the builder's to check, which is said once, over the list.
  await expect(
    taskDrawer.getByRole('list', { name: 'Acceptance criteria' }).getByText(DEVICE_CRITERION),
  ).toBeVisible();
  await expect(taskDrawer.getByText('Yours to check', { exact: true })).toHaveCount(1);
  // What the build wrote last is on the card under its own phase, apart from the review's verdict.
  const report = taskDrawer.getByTestId('task-report');
  await openBriefRow(taskDrawer, 'Build report');
  await expect(report.getByText('Implementer')).toBeVisible();
  await expect(
    report.getByText('Wrote src/greeting/hello.txt and committed it.').last(),
  ).toBeVisible();
  // For you holds what the builder watches: the watchpoint the run's file hit, with the agent's reason, the reviewer's
  // check and the hunk, kept with the run.
  const forYou = taskDrawer.getByTestId('for-you');
  await openBriefRow(taskDrawer, 'For you');
  // A Review watchpoint's fold starts open, and a Show one's closed until the builder opens it.
  await forYou.getByRole('button', { name: /^Greetings/ }).click();
  await expect(
    forYou.getByText('Adds the greeting file the gate looks for.').first(),
  ).toBeVisible();
  await expect(forYou.getByText('✓ A plain text file, as the gate expects.').first()).toBeVisible();
  await expect(forYou.getByText('src/greeting/hello.txt').first()).toBeVisible();
  await expect(forYou.getByText('added line 1: hello').first()).toBeAttached();
  // Evals sits beside it: the suite the change touched hasn't run since, with its live command to copy.
  const evals = taskDrawer.getByTestId('eval-coverage');
  await expect(evals).toContainText('1 not run');
  await openBriefRow(taskDrawer, 'Evals');
  await expect(evals.getByText('Greeting tone')).toBeVisible();
  await expect(evals.getByText('not run', { exact: true })).toBeVisible();
  await expect(evals.getByText('Changes src/greeting/hello.txt')).toBeVisible();
  await expect(evals.getByText('make eval-greeting')).toBeVisible();
  // The run lowered the eval's bar, and the Evals watchpoint says so, naming the line it read.
  await forYou.getByRole('button', { name: /Evals/ }).click();
  await expect(forYou.getByText('bar lowered (GATE = dict(minimum_rate=0.5))')).toBeVisible();
  await openBriefRow(taskDrawer, 'Reviews');
  await expect(taskDrawer.getByTestId('review-phase').first()).toHaveText('Review');
  // Activity tells the run in order: its start, the build and the review that passed it.
  await taskDrawer.getByRole('tab', { name: /Activity/ }).click();
  const activity = taskDrawer.getByTestId('task-activity');
  await expect(activity.getByText('Review passed').first()).toBeVisible();
  await expect(activity.getByText('Built', { exact: true }).first()).toBeVisible();
  await expect(activity.getByText('Started', { exact: true })).toBeVisible();
  await taskDrawer.getByRole('tab', { name: 'Brief' }).click();
  // The builder asks to check it themselves, after it landed: its other criterion joins their QA checklist now.
  const haveMeCheck = taskDrawer.getByRole('switch', { name: 'Have Me Check This' });
  await haveMeCheck.click();
  await expect(haveMeCheck).toBeChecked();

  // The task is linked to a Linear issue, so the reporter writes to it. Its updates are due 30 s after the
  // events, on the daemon's real clock; the Linear row lists them and settles with none left waiting.
  await openBriefRow(taskDrawer, 'Linear');
  const updates = taskDrawer.getByRole('list', { name: 'Linear updates' });
  const ended = updates.getByRole('listitem', { name: 'Run ended' });
  await expect(ended).toBeVisible({ timeout: 90_000 });
  await expect(updates.locator('[data-state="pending"]')).toHaveCount(0, { timeout: 90_000 });
  await expect(updates.locator('[data-state="failed"]')).toHaveCount(0);
  await expect(ended).toHaveAttribute('data-state', 'recorded');
  await page.keyboard.press('Escape');

  // The criterion only the builder can try (a device) is a step on the project's QA checklist, added when the
  // change landed. The builder ticks it when they like; it stays ticked, under Done, after a reload.
  const factoryProject = await openProject(page);
  await factoryProject.getByRole('button', { name: /^QA checklist.*2 open/ }).click();
  const deviceStep = factoryProject.getByRole('checkbox', { name: DEVICE_STEP });
  await expect(deviceStep).not.toBeChecked();
  // Each step says why it is the builder's.
  await expect(factoryProject.getByText('Needs a real device.', { exact: true })).toBeVisible();
  await expect(factoryProject.getByText('You asked to check this.', { exact: true })).toBeVisible();
  // The ticked step stays where it was, ticked; the Done fold takes it when the list is next opened. The box is
  // controlled and shows its tick a moment after the click, which `check()` would read as no change.
  await deviceStep.click();
  await expect(factoryProject.getByRole('button', { name: /^QA checklist.*1 open/ })).toBeVisible();
  await expect(deviceStep).toBeChecked();
});

test('saves the Linear, Integrations and Watchpoints settings, and the QA step stays ticked', async ({
  page,
  request,
}) => {
  const projectId = loopProjectId;
  await selectProject(page, projectId);
  await page.goto('/board');
  const reloadedProject = await openProject(page);
  await reloadedProject.getByRole('button', { name: /^QA checklist.*1 open/ }).click();
  await reloadedProject.getByRole('button', { name: 'Done (1)' }).click();
  await expect(reloadedProject.getByRole('checkbox', { name: DEVICE_STEP })).toBeChecked();

  // Settings › Linear: one switch reads and updates issues, and a key is one button away. A status row shows
  // 10db's default until the builder types one, which stays after a reload.
  await page.goto('/settings/linear');
  const useLinear = page.getByRole('switch', { name: 'Use Linear', exact: true });
  await expect(useLinear).toBeChecked();
  await page.getByRole('button', { name: 'Use an API Key', exact: true }).click();
  await expect(page.getByLabel('Linear API Key')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'When it lands Status' })).toHaveAttribute(
    'placeholder',
    'In Review',
  );
  await page.getByRole('textbox', { name: 'When it lands Status' }).fill('In Review');
  await page.getByRole('textbox', { name: 'When it lands Label' }).fill('Ready for Release');
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'When it lands Status' })).toHaveValue(
    'In Review',
  );
  await expect(page.getByRole('textbox', { name: 'When it lands Label' })).toHaveValue(
    'Ready for Release',
  );

  // Settings › Integrations: Linear is on for the project; turning it off leaves the switch off.
  await page.goto('/settings/integrations');
  const reportSwitch = page.getByRole('switch', {
    name: 'Linear for e2e',
    exact: true,
  });
  await expect(reportSwitch).toBeChecked();
  // A card still loading above is shorter than the card it becomes, and moves the switch from under the click.
  await expect(page.getByRole('status', { name: /^Loading / })).toHaveCount(0);
  // A switch with no visible label has its track over the input: click the label that holds both, as a person does.
  await reportSwitch.locator('xpath=..').click();
  await expect(reportSwitch).not.toBeChecked();
  // Off there is off here, with nothing left to set.
  await page.goto('/settings/linear');
  await expect(useLinear).not.toBeChecked();
  await expect(page.getByRole('table', { name: 'Issue Status' })).toHaveCount(0);

  // Settings › Watchpoints: All Projects holds your list; a project page follows it, sets one here or turns it off
  // here, and never writes your list.
  const readYours = async () =>
    YourWatchpoints.parse(
      await (
        await request.get(`${daemonUrl}/settings/watchpoints`, {
          headers: auth,
        })
      ).json(),
    );
  const readHere = async () =>
    ProjectEntries.parse(
      await (
        await request.get(`${daemonUrl}/projects/${projectId}/watchpoints`, {
          headers: auth,
        })
      ).json(),
    ).entries;
  await page.goto('/settings/all-watchpoints');
  // When It Matches is a fader of four stops: a stop's tooltip says what it gets, and one click sets it.
  const promptsFader = page.getByRole('radiogroup', { name: 'When Prompts matches' });
  await promptsFader.getByRole('radio', { name: 'Hold' }).hover();
  await expect(page.getByRole('tooltip')).toContainText('the merge waits for your answer');
  await promptsFader.getByRole('radio', { name: 'Review' }).click();
  await expect
    .poll(async () => (await readYours()).find((w) => w.key === 'prompts')?.loudness)
    .toBe('review');
  // Sort by Loudness is on: the row sits in its band, which says what the band gets.
  await expect(page.getByRole('switch', { name: 'Sort by Loudness' })).toBeChecked();
  await expect(
    page.getByRole('group', { name: 'Review' }).getByRole('listitem', { name: 'Prompts' }),
  ).toBeVisible();
  // The row carries its 14-day noise bar. The risky-only option lives in the drawer, under the fader, and is
  // offered where the watchpoint's changes can be told apart: Migrations has it, Prompts does not.
  await expect(page.getByRole('listitem', { name: 'Prompts' }).getByTestId('noise')).toBeVisible();
  await page
    .getByRole('listitem', { name: 'Prompts' })
    .getByText('Prompts', { exact: true })
    .click();
  const prompts = page.getByRole('dialog', { name: 'Watchpoint Prompts' });
  await expect(prompts.getByRole('radio', { name: 'Review' })).toBeChecked();
  await expect(prompts.getByRole('switch', { name: 'Review only risky changes' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page
    .getByRole('listitem', { name: 'Migrations' })
    .getByText('Migrations', { exact: true })
    .click();
  const migrations = page.getByRole('dialog', { name: 'Watchpoint Migrations' });
  await migrations.getByRole('radio', { name: 'Hold' }).click();
  await migrations
    .getByRole('switch', { name: 'Hold only risky changes' })
    .locator('xpath=..')
    .click();
  await page.getByRole('button', { name: 'Save Watchpoint' }).click();
  await expect
    .poll(async () => (await readYours()).find((w) => w.key === 'migrations')?.cardOnlyOnRisky)
    .toBe(true);
  await chooseScope(page, 'This Project');
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Watchpoints', exact: true })
    .click();
  const promptsHere = page.getByRole('radiogroup', { name: 'When Prompts matches' });
  // A row that follows All Projects shows All Projects' choice; there is no separate Default.
  await expect(promptsHere.getByRole('radio', { name: 'Review' })).toBeChecked();
  // Rows keep their place while the level changes in your order, so the rest of the page works unsorted.
  await page.getByRole('switch', { name: 'Sort by Loudness' }).locator('xpath=..').click();
  await expect(page.getByRole('switch', { name: 'Sort by Loudness' })).not.toBeChecked();
  // The row counts what each watchpoint covers in the checkout: the run's file landed under Greetings.
  await expect(
    page.getByRole('listitem', { name: /Greetings/ }).getByText(/^[1-9]\d* files?$/),
  ).toBeVisible();
  // The project's own Review watchpoint sits on the Review stop.
  const reviewRow = page.getByRole('listitem', { name: /Greeting Check/ });
  await expect(reviewRow.getByRole('radio', { name: 'Review' })).toBeChecked();
  await promptsHere.getByRole('radio', { name: 'Off' }).click();
  await expect
    .poll(async () => (await readHere()).find((e) => e.key === 'prompts'))
    .toEqual({ key: 'prompts', off: true });
  // Picking All Projects' choice again goes back to following it.
  await promptsHere.getByRole('radio', { name: 'Review' }).click();
  await expect.poll(async () => (await readHere()).some((e) => e.key === 'prompts')).toBe(false);
  // The project page changed only the project's entries: your list is as All Projects left it.
  expect((await readYours()).find((w) => w.key === 'prompts')?.loudness).toBe('review');
  expect((await readHere()).map((e) => e.key)).toEqual([
    'greetings',
    'greeting-check',
    'greeting-doubt',
    'evals',
  ]);
});

test('records a decision, shows the lane screenshot, and lists what the watchpoints matched under Updates', async ({
  page,
  request,
}) => {
  const projectId = loopProjectId;
  const taskDrawer = page.getByRole('dialog', { name: 'Task' });
  await selectProject(page, projectId);
  // The project's settings list Board Columns, which the rail's Board link would also match.
  await page.goto('/board');
  await expectView(page, 'Board');
  // Knowledge: a decision written through the API (as Claude Code would) appears in the open view
  // without a reload, with where it came from.
  await open(page, 'Knowledge');
  await page.getByRole('tab', { name: 'Decisions' }).click();
  const written = await request.post(`${daemonUrl}/projects/${projectId}/decisions`, {
    headers: auth,
    data: {
      question: 'Which greeting file?',
      choice: 'hello.txt',
      rationale: 'The gate looks for it.',
      source: { via: 'claude_code', quote: 'keep it hello.txt' },
    },
  });
  expect(written.ok()).toBe(true);
  const decisions = page.getByRole('table', { name: 'Decisions' });
  await expect(decisions.getByText('hello.txt')).toBeVisible();
  await decisions.getByRole('button', { name: 'Open Which greeting file? → hello.txt' }).click();
  const provenance = page.getByRole('dialog', { name: 'Decision' });
  await expect(provenance.getByText('The gate looks for it.')).toBeVisible();
  await expect(provenance.getByText('Claude Code')).toBeVisible();
  await expect(provenance.getByText('keep it hello.txt')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(provenance).toBeHidden();

  // The MCP commit really landed: the finished run's changes hold the one commit it made.
  const runs = await request.get(`${daemonUrl}/workstreams?active=false`, {
    headers: auth,
  });
  const run = Runs.parse(await runs.json()).find((w) => w.taskTitle === TASK);
  expect(run).toBeDefined();
  const changes = await request.get(`${daemonUrl}/workstreams/${run?.id ?? ''}/changes`, {
    headers: auth,
  });
  expect(changes.ok()).toBe(true);
  expect(Changes.parse(await changes.json()).commits).toHaveLength(1);
  // The base holds the run's work as one landing commit, named for the task.
  expect(git('log', '-1', '--format=%s', 'HEAD', '--', 'src/greeting/hello.txt')).toBe(TASK);

  // A lane's browser_screenshot would leave one picture and its evidence on the task; the e2e daemon runs
  // no browser, so they are seeded. The drawer shows the picture under its note, with the page it came from.
  const LANE_NOTE = 'The greeting page after saving';
  runSeed(
    'seed-lane-screen',
    E2E_DATA,
    JSON.stringify({
      workstreamId: run?.id,
      url: 'http://127.0.0.1:4455/greeting',
      title: 'Greeting',
      note: LANE_NOTE,
    }),
  );
  await page.goto('/board');
  await expectView(page, 'Board');
  await page
    .getByRole('list', { name: 'Done tasks' })
    .getByRole('listitem', { name: TASK })
    .click();
  await openBriefRow(page.getByRole('dialog', { name: 'Task' }), 'Pictures');
  const laneGroup = page.getByRole('dialog', { name: 'Task' }).getByRole('group', {
    name: 'Screenshots the run took',
  });
  await expect(laneGroup.getByText(LANE_NOTE)).toBeVisible();
  await expect(laneGroup.getByText('http://127.0.0.1:4455/greeting')).toBeVisible();
  await expect(laneGroup.getByRole('img')).toBeVisible();
  await page.keyboard.press('Escape');

  // Reopening the window loses nothing: the state comes back from the daemon.
  await page.reload();
  await expectView(page, 'Board');
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: TASK }),
  ).toBeVisible();
  await open(page, 'Inbox');
  // A passing gate raises no card: the only answer it could offer was one that closed it.
  await expect(page.getByText(`Review: ${TASK}`)).toHaveCount(0);
  await expect(page.getByText(QUESTION)).toHaveCount(0);
  // No watchpoint here holds, so none left a card: each has a row under Updates, told once its reviewer ended.
  await expect(page.getByText(/A change touches/)).toHaveCount(0);
  await page
    .getByRole('radiogroup', { name: 'Inbox list' })
    .locator('label', { hasText: 'Updates' })
    .click();
  const updateRow = (name: string) =>
    page.getByRole('option', { name: new RegExp(`${name} · \\d+ tasks?`) });
  // A reviewer's doubt leads its row and its task, in the reviewer's words.
  await expect(updateRow('Greeting Doubt')).toContainText(`A reviewer has a concern: ${TASK}`);
  await updateRow('Greeting Doubt').click();
  await expect(page.getByText('Unsure the greeting wording is friendly.')).toBeVisible();
  await expect(page.getByText('src/greeting/hello.txt').first()).toBeVisible();
  // View Changes has the hunks and the notes For You has.
  await page.getByRole('button', { name: 'View Changes' }).first().click();
  const changed = page.getByRole('dialog', { name: `Greeting Doubt in ${TASK}` });
  await expect(changed.getByText('Adds the greeting file the gate looks for.')).toBeVisible();
  await expect(changed.getByText('added line 1: hello')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(changed).toBeHidden();
  // View Task opens the task's drawer over the Inbox; Back closes it and the update is still there.
  await page.getByRole('button', { name: 'View Task', exact: true }).first().click();
  await expect(taskDrawer).toBeVisible();
  await expect(page).toHaveURL(/\/inbox\?.*task=/);
  await expectView(page, 'Inbox');
  await page.goBack();
  await expect(taskDrawer).toBeHidden();
  // A hit the reviewer cleared says why under its own watchpoint.
  await updateRow('Greeting Check').click();
  await expect(page.getByText('Reviewer cleared it: Only adds a greeting file.')).toBeVisible();

  // A locked card's reason is reachable from the keyboard, not only on hover.
  await open(page, 'Board');
  const locked = page
    .getByRole('list', { name: 'Done tasks' })
    .getByRole('button', { name: TASK, exact: true });
  await locked.focus();
  await expect(locked).toBeFocused();
  await expect(locked).toHaveAccessibleDescription(
    /Done cards stay where they finished; they can’t be dragged$/,
  );

  // A separate copy: the task is made while the project works in Your Folder, then Settings sets Where Tasks
  // Work to Separate Copies (with a teardown command and a passing gate) and Move Open Tasks moves it. It runs on
  // the fake adapter and lands on the base only after review and a gate on its commit.
  const copyTask = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: {
      title: COPY_TASK,
      acceptanceCriteria: ['src/greeting/farewell.txt exists'],
      areas: ['greeting', 'farewell'],
    },
  });
  expect(copyTask.ok()).toBe(true);
  // The copy's own app is a stand-in server on this machine; the start command, run in copies, prints the
  // address it answers at. The project has no app address, so no picture asks for it: only the card's Open
  // Preview does. The commands live on App Preview; set here so General's save of Separate Copies finds them.
  await new Promise<void>((done) => copyApp.listen(0, '127.0.0.1', done));
  const copyAppAddress = copyApp.address();
  if (copyAppAddress === null || typeof copyAppAddress === 'string')
    throw new Error('the copy app has no port');
  copyAppUrl = `http://127.0.0.1:${String(copyAppAddress.port)}/`;
  const commands = await request.patch(`${daemonUrl}/projects/${projectId}`, {
    headers: auth,
    data: {
      appStartCommand: `echo ${copyAppUrl.slice(0, -1)}`,
      copiesRunApp: true,
      copyTeardownCommand: 'echo torn-down-$TENDB_COPY_ID-$TENDB_COPY_NAME',
    },
  });
  expect(commands.ok()).toBe(true);
  await open(page, 'Settings');
  await chooseScope(page, 'This Project');
  // The copy's gate waits for the release file, so the copy stands (its card and drawer offer a preview) until
  // the test has looked at both, however slowly the browser goes; the file stays, so later gates pass at once.
  await page
    .getByRole('textbox', { name: 'Gate Command' })
    .fill(
      `test -f src/greeting/farewell.txt && until test -f '${gateRelease}'; do sleep 0.2; done`,
    );
  // Picked from the keyboard: the Unsaved bar is sticky at the page's foot and can sit over the control, so a
  // click at its point lands on the bar instead.
  const separateCopies = page.getByRole('radio', { name: 'Separate Copies' });
  await separateCopies.focus();
  await separateCopies.press('Space');
  await expect(separateCopies).toBeChecked();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  // Move Open Tasks offers what the saved default would do, and moves it on confirm.
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const moveOpen = page.getByRole('dialog', { name: 'Move Open Tasks' });
  await expect(moveOpen).toContainText('to Separate Copies');
  await moveOpen.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(moveOpen).toBeHidden();
  await expect(page.getByText('Move Open Tasks')).toBeHidden();
});

test('lands a separate copy on the base after its gate, and runs two copies at once', async ({
  page,
  request,
}) => {
  const projectId = loopProjectId;
  const taskDrawer = page.getByRole('dialog', { name: 'Task' });
  await selectProject(page, projectId);
  await page.goto('/board');
  await expectView(page, 'Board');
  await page.getByRole('button', { name: COPY_TASK, exact: true }).click();
  await editTask(taskDrawer);
  await expect(page.getByRole('radio', { name: 'Separate copy' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(taskDrawer).toBeHidden();
  await page.getByRole('button', { name: 'More board actions' }).click();
  await page.getByRole('menuitem', { name: /Start Ready Tasks/ }).click();
  const copySheet = page.getByRole('dialog', { name: 'Start a Batch' });
  await copySheet.getByRole('checkbox', { name: OTHER }).uncheck();
  await copySheet.getByRole('checkbox', { name: COPY_TASK }).check();
  await copySheet.getByRole('button', { name: 'Start 1 task' }).click();
  await expect(copySheet).toBeHidden();

  // The drawer offers to try the task's own app, with what starting it costs; the button runs the project's start command
  // and opens the address it prints in a new tab (the browser has no Preview window). The drawer then says where it runs.
  await page.getByRole('button', { name: COPY_TASK, exact: true }).click();
  const panel = taskDrawer.getByTestId('try-it');
  const tryIt = panel.getByRole('button', { name: 'Try It', exact: true });
  await expect(tryIt).toBeVisible({ timeout: 60_000 });
  await expect(panel).toContainText(/about \d+\.\d GB of memory/);
  // The copy its work stands in opens in the builder's editor (the opener here records, and launches nothing).
  await panel.getByRole('button', { name: 'Open in Editor' }).click();
  const editorLog = resolve(E2E_DATA, 'open-in-editor.log');
  await expect
    .poll(() => {
      const [, folder = ''] = existsSync(editorLog)
        ? readFileSync(editorLog, 'utf8').trim().split('\t')
        : [];
      return existsSync(resolve(folder, '.git')) && folder !== '' && folder !== E2E_REPO;
    })
    .toBe(true);
  const startedTab = page.waitForEvent('popup');
  await tryIt.click();
  await expect.poll(async () => (await startedTab).url(), { timeout: 30_000 }).toBe(copyAppUrl);
  await expect(panel).toHaveAttribute('data-state', 'running', { timeout: 30_000 });
  await expect(panel).toContainText(new URL(copyAppUrl).host);
  await expect(panel.getByRole('button', { name: 'Open App' })).toBeVisible();
  // Its run still uses the copy, so nothing offers to stop the app under it.
  await expect(panel.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(taskDrawer).toBeHidden();
  // The card face has no Try It; its ⋯ menu has, and opens the same app.
  await expect(page.getByRole('button', { name: 'Try It', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: `Actions for ${COPY_TASK}` }).click();
  const openedTab = page.waitForEvent('popup');
  await page.getByRole('menuitem', { name: 'Try It', exact: true }).click();
  await expect.poll(async () => (await openedTab).url(), { timeout: 30_000 }).toBe(copyAppUrl);
  writeFileSync(gateRelease, '');
  await new Promise<void>((done) => {
    copyApp.close(() => {
      done();
    });
  });

  const copyBatch = async () =>
    (await batches(request, projectId)).find((b) => b.title.includes(COPY_TASK));
  // SHIPPED is the landing's own write, made after the gate passed on the exact commit.
  await expect.poll(async () => (await copyBatch())?.state, { timeout: 180_000 }).toBe('SHIPPED');
  const landed = await copyBatch();
  expect(landed?.gateExitCode).toBe(0);
  const gateLog = landed?.gateLogPath ?? '';
  expect(existsSync(gateLog)).toBe(true);
  const base = landed?.baseBranch ?? '';
  expect(git('log', base, '--format=%s')).toContain('Add the farewell');
  // The base moved only after the gate's evidence was written, and the builder's folder shows the work.
  const movedAt = Number(
    /@\{(\d+)\}/.exec(git('reflog', 'show', base, '--date=unix', '--format=%gd', '-n', '1'))?.[1],
  );
  expect(Math.floor(statSync(gateLog).mtimeMs / 1000)).toBeLessThanOrEqual(movedAt);
  expect(readFileSync(resolve(E2E_REPO, 'src/greeting/farewell.txt'), 'utf8')).toBe('goodbye\n');
  expect(git('status', '--porcelain')).toBe('');
  // Retiring runs the pinned teardown, then removes the copy's worktree.
  const tornDown = (): string | undefined => {
    const dir = resolve(E2E_DATA, 'logs', 'teardown');
    if (!existsSync(dir)) return undefined;
    const log = readdirSync(dir).find((f) => f.startsWith(`batch-${landed?.id ?? ''}-`));
    return log === undefined ? undefined : readFileSync(resolve(dir, log), 'utf8');
  };
  await expect
    .poll(tornDown, { timeout: 60_000 })
    .toMatch(/torn-down-[0-9a-f]{12}-[a-z0-9-]+-10db-[a-z0-9-]+-[0-9a-f]{4}/);
  await expect.poll(async () => (await copyBatch())?.worktreePath, { timeout: 60_000 }).toBeNull();
  expect(git('worktree', 'list', '--porcelain')).not.toContain(landed?.id ?? 'no-batch');
  await page.reload();
  await expect(
    page.getByRole('list', { name: 'Done tasks' }).getByRole('listitem', { name: COPY_TASK }),
  ).toBeVisible();

  // A task that cannot be a copy (its areas name the deps hazard) starts in Your Folder with the reason, not a card.
  const unfit = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: 'Bump a dependency', acceptanceCriteria: ['it is bumped'], areas: ['deps'] },
  });
  expect(unfit.ok()).toBe(true);
  const unfitId = z.object({ id: z.string() }).parse(await unfit.json()).id;
  // The rule leaves a deps task in Your Folder, so the builder places it in a copy by hand.
  const placed = await request.patch(`${daemonUrl}/tasks/${unfitId}`, {
    headers: auth,
    data: { workspaceMode: 'worktree' },
  });
  expect(placed.ok()).toBe(true);
  const unfitStart = await request.post(`${daemonUrl}/tasks/${unfitId}/start`, {
    headers: auth,
  });
  // A folder start answers with its run (201), not a batch (202).
  expect(unfitStart.status()).toBe(201);
  const unfitTask = await request.get(`${daemonUrl}/tasks/${unfitId}`, { headers: auth });
  expect(
    z
      .object({ workspaceMode: z.string(), placementReason: z.string().nullable() })
      .parse(await unfitTask.json()),
  ).toMatchObject({ workspaceMode: 'shared', placementReason: expect.stringContaining('deps') });

  // Two copies run at once: with room for two under Most Tasks at Once, both of two started copy tasks are cut
  // and open together instead of the second waiting for the first.
  const twoAtOnce = await request.patch(`${daemonUrl}/projects/${projectId}`, {
    headers: auth,
    data: { maxLanes: 2 },
  });
  expect(twoAtOnce.ok()).toBe(true);
  const pair = ['Add the first copy note', 'Add the second copy note'];
  for (const title of pair) {
    const made = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      data: {
        title,
        acceptanceCriteria: [`${title} exists`],
        areas: ['greeting'],
      },
    });
    expect(made.ok()).toBe(true);
    const task = z.object({ id: z.string() }).parse(await made.json());
    const placed = await request.patch(`${daemonUrl}/tasks/${task.id}`, {
      headers: auth,
      data: { workspaceMode: 'worktree' },
    });
    expect(placed.ok()).toBe(true);
    const started = await request.post(`${daemonUrl}/tasks/${task.id}/start`, {
      headers: auth,
    });
    expect(started.ok()).toBe(true);
  }
  const copiesOf = async () =>
    (await batches(request, projectId)).filter((b) =>
      pair.some((title) => b.title.includes(title)),
    );
  await expect
    .poll(async () => (await copiesOf()).filter((b) => b.state === 'OPEN').length, {
      timeout: 120_000,
    })
    .toBe(2);
  // Left running they would hold both lanes: their runs are cancelled.
  const copyRuns = async () =>
    (await activeRuns(request)).filter((run) => pair.includes(run.taskTitle));
  for (const run of await copyRuns())
    expect(
      (await request.post(`${daemonUrl}/workstreams/${run.id}/cancel`, { headers: auth })).ok(),
    ).toBe(true);
  // The hanging runs end once their cancel settles, which frees both lanes. The copies are not abandoned:
  // with every run cancelled each goes on to its landing, which an abandon would race.
  await expect.poll(async () => (await copyRuns()).length, { timeout: 60_000 }).toBe(0);
});

test('adds a board column and accounts, sets a backup harness, and saves Gates at Once', async ({
  page,
  request,
}) => {
  const projectId = loopProjectId;
  await selectProject(page, projectId);
  await page.goto('/board');
  await expectView(page, 'Board');

  // Settings: add a human column, and accounts work.
  await open(page, 'Settings');
  await expectAccessible(page, 'settings, overview');
  await chooseScope(page, 'This Project');
  await page.getByRole('link', { name: /Board Columns/ }).click();
  await page.getByLabel('New Column').fill('Exploring');
  const addColumn = page.getByRole('button', { name: 'Add Column' });
  await addColumn.click();
  await expect(
    page.getByRole('table', { name: 'Board columns' }).getByText('Exploring'),
  ).toBeVisible();

  // Accounts: the default account is Ready only because the loop above already ran a task; the first
  // session's probe recorded its identity (the fake adapter reports builder@example.com).
  await chooseScope(page, 'All Projects');
  await page.getByRole('link', { name: /Accounts/ }).click();
  const accounts = page.getByRole('table', { name: 'Accounts' });
  await expect(accounts.getByRole('row', { name: /Claude plan/ }).getByText('Ready')).toBeVisible();

  // A second subscription: its drawer signs in from the app, with no Terminal path.
  await page.getByRole('button', { name: 'Add Account' }).click();
  const addAccount = page.getByRole('dialog', { name: 'Add Account' });
  await addAccount.getByRole('textbox', { name: 'Label' }).fill('Company A');
  await addAccount.getByRole('button', { name: 'Create' }).click();
  await expect(addAccount).toBeHidden();
  const drawer = page.getByRole('dialog', { name: 'Company A' });
  await expect(drawer.getByRole('button', { name: 'Connect' })).toBeVisible();
  await expect(drawer.getByRole('button', { name: /Terminal/ })).toHaveCount(0);
  // The daemon says who signs this account in: its name and its word for the group.
  const claudeCheck = await holdIdentityCheck(page);
  await drawer.getByRole('button', { name: 'Check Sign-In' }).click();
  await expect(drawer.getByText('Starting Claude Code to read the account…')).toBeVisible();
  await claudeCheck.release();
  await expect(drawer.getByText('Organization: Acme')).toBeVisible();
  await drawer.getByRole('button', { name: 'Confirm' }).click();
  await expect(drawer).toHaveAccessibleName('Company A · builder@example.com');
  await expect(drawer.getByRole('button', { name: 'Confirm' })).toBeHidden();
  await drawer.getByRole('button', { name: 'Close' }).click();
  await expect(drawer).toBeHidden();
  const companyA = accounts.getByRole('row', { name: /Company A/ });
  await expect(companyA).toContainText('builder@example.com');
  await expect(companyA.getByText('Ready')).toBeVisible();

  // An API key account starts without a secret. Saving one would write the login Keychain, so the
  // end to end run stops at "No Secret Yet".
  await page.getByRole('button', { name: 'Add Account' }).click();
  await addAccount.getByLabel('Kind').click();
  await page.getByRole('option', { name: 'Anthropic API key' }).click();
  await addAccount.getByRole('textbox', { name: 'Label' }).fill('Client B');
  await addAccount.getByRole('textbox', { name: 'Monthly Cap (USD)' }).fill('500');
  await addAccount.getByRole('button', { name: 'Create' }).click();
  await expect(addAccount).toBeHidden();
  const clientB = page.getByRole('dialog', { name: /Client B/ });
  await expect(clientB.getByText('No Secret Yet')).toBeVisible();
  await clientB.getByRole('button', { name: 'Close' }).click();
  await expect(clientB).toBeHidden();
  await expect(
    accounts.getByRole('row', { name: /Client B/ }).getByText('Needs a Secret'),
  ).toBeVisible();

  // A ChatGPT plan is Codex's: the same drawer, in Codex's words.
  await page.getByRole('button', { name: 'Add Account' }).click();
  await addAccount.getByLabel('Kind').click();
  await page.getByRole('option', { name: 'ChatGPT plan' }).click();
  await addAccount.getByRole('textbox', { name: 'Label' }).fill('ChatGPT D');
  await addAccount.getByRole('button', { name: 'Create' }).click();
  await expect(addAccount).toBeHidden();
  const chatGpt = page.getByRole('dialog', { name: /ChatGPT D/ });
  await expect(chatGpt.getByRole('button', { name: /Terminal/ })).toHaveCount(0);
  const codexCheck = await holdIdentityCheck(page);
  await chatGpt.getByRole('button', { name: 'Check Sign-In' }).click();
  await expect(chatGpt.getByText('Starting Codex to read the account…')).toBeVisible();
  await codexCheck.release();
  await expect(chatGpt.getByText('Workspace: Acme')).toBeVisible();
  await chatGpt.getByRole('button', { name: 'Close' }).click();
  await expect(chatGpt).toBeHidden();

  // An OpenRouter account runs Codex, so a project's Harness section offers it. Saving its key would write
  // the login Keychain, so the key's request is dropped: the account exists, and says its key wasn't saved.
  await page.route(/\/accounts\/[^/]+\/secret$/, (route) => route.abort());
  await page.getByRole('button', { name: 'Add Account' }).click();
  await addAccount.getByLabel('Kind').click();
  await page.getByRole('option', { name: 'OpenRouter Key' }).click();
  await addAccount.getByRole('textbox', { name: 'Label' }).fill('Router C');
  await addAccount.getByLabel('OpenRouter Key').fill('not-a-key');
  await addAccount.getByRole('button', { name: 'Create' }).click();
  await expect(addAccount.getByRole('alert')).toContainText("key wasn't saved");
  await addAccount.getByRole('button', { name: 'Open Account' }).click();
  await expect(addAccount).toBeHidden();
  const routerC = page.getByRole('dialog', { name: /Router C/ });
  await expect(routerC.getByText('No Secret Yet')).toBeVisible();
  await routerC.getByRole('button', { name: 'Close' }).click();
  await expect(accounts.getByRole('row', { name: /Router C/ })).toContainText('Runs Codex');
  await page.unroute(/\/accounts\/[^/]+\/secret$/);
  await chooseScope(page, 'This Project');
  await page.getByRole('link', { name: 'Harness', exact: true }).click();
  // The daily ceiling of 10db's own work: its three fields at their defaults, and today's counted line.
  await expect(page.getByRole('textbox', { name: 'Daily Ceiling, Dollars' })).toHaveValue('$10');
  await expect(
    page.getByRole('textbox', { name: "Daily Ceiling, Share of the Plan's Limit" }),
  ).toHaveValue('10%');
  await expect(
    page.getByRole('textbox', { name: 'Daily Ceiling, Sessions Not Measured' }),
  ).toHaveValue('20');
  await expect(page.getByTestId('auto-ceiling-today')).toContainText(
    "Today: $0.00 · 0% of the plan's limit · 0 sessions not measured",
  );
  // The project runs Claude Code on its Claude plan. Under Claude Code the OpenRouter account is greyed out.
  await expect(page.getByRole('combobox', { name: 'Harness', exact: true })).toHaveValue(
    'Claude Code',
  );
  await page.getByRole('combobox', { name: 'Account', exact: true }).click();
  await expect(page.getByRole('option', { name: /Router C/ })).toHaveAttribute(
    'data-combobox-disabled',
    'true',
  );
  await page.keyboard.press('Escape');

  // The backup is Codex on Router C. The store refuses a pay-as-you-go backup without a monthly cap, so
  // Router C gets one first. A Claude plan's login can't run Codex, and the option says why.
  const accountRows = z
    .array(z.object({ id: z.string(), label: z.string() }))
    .parse(await (await request.get(`${daemonUrl}/accounts`, { headers: auth })).json());
  const routerId = accountRows.find((a) => a.label === 'Router C')?.id;
  const planId = accountRows.find((a) => a.label === 'Claude plan')?.id;
  if (routerId === undefined || planId === undefined) throw new Error('accounts missing');
  expect(
    (
      await request.patch(`${daemonUrl}/accounts/${routerId}`, {
        headers: auth,
        data: { monthlyCapUsd: 50 },
      })
    ).ok(),
  ).toBe(true);
  const backupHarness = page.getByRole('combobox', { name: 'Backup Harness', exact: true });
  const backupAccount = page.getByRole('combobox', { name: 'Backup Account', exact: true });
  await backupHarness.click();
  await page.getByRole('option', { name: /^Codex/ }).click();
  await backupAccount.click();
  const claudePlan = page.getByRole('option', { name: /Company A/ });
  await expect(claudePlan).toHaveAttribute('data-combobox-disabled', 'true');
  await expect(claudePlan).toContainText(
    "Anthropic's terms allow a Claude plan's login only in Claude Code.",
  );
  await page.getByRole('option', { name: /Router C/ }).click();
  // The backup's harness gets its cards, marked, after the main one's.
  await expect(page.getByRole('heading', { name: 'Codex (on backup)' })).toBeVisible();
  // Codex describes the features it means people to try, and a removed one is left out.
  await expect(page.getByRole('row', { name: /^network_proxy/ })).toContainText('Set by 10db');
  await expect(page.getByRole('button', { name: 'About network_proxy' })).toBeVisible();
  await expect(page.getByText('1 removed feature hidden.')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Codex Lanes Run With (on backup)' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Claude', exact: true })).toBeVisible();
  const savedPair = page.getByRole('button', { name: 'Save', exact: true });
  await savedPair.click();
  await expect(savedPair).toBeHidden();
  const pairOf = async () =>
    z
      .array(
        z.object({
          id: z.string(),
          accountId: z.string(),
          fallbackAccountId: z.string().nullable(),
        }),
      )
      .parse(await (await request.get(`${daemonUrl}/projects`, { headers: auth })).json())
      .find((project) => project.id === projectId);
  expect(await pairOf()).toMatchObject({ accountId: planId, fallbackAccountId: routerId });
  await page.reload();
  await expect(backupHarness).toHaveValue('Codex');
  await expect(backupAccount).toHaveValue('Router C');
  await expect(page.getByRole('heading', { name: 'Codex (on backup)' })).toBeVisible();

  // A save drafted before the project moved is refused, and the page shows the project as it is now. The
  // builder takes the backup off; meanwhile the project moves onto Router C, as a usage limit would move it.
  // Mantine hides its clear button from the accessibility tree, so it is found by its label.
  await page.locator('[aria-label="Clear Backup Account"]').click();
  await expect(savedPair).toBeVisible();
  expect(
    (
      await request.patch(`${daemonUrl}/projects/${projectId}`, {
        headers: auth,
        data: {
          accountId: routerId,
          expectedAccountId: planId,
          expectedFallbackAccountId: routerId,
        },
      })
    ).ok(),
  ).toBe(true);
  await savedPair.click();
  await expect(page.getByRole('alert').filter({ hasText: 'This project moved' })).toBeVisible();
  // The refused save did not move the project back or clear its backup.
  expect(await pairOf()).toMatchObject({ accountId: routerId, fallbackAccountId: routerId });
  // Back on the Claude plan with no backup, for the tests after this one.
  expect(
    (
      await request.patch(`${daemonUrl}/projects/${projectId}`, {
        headers: auth,
        data: {
          accountId: planId,
          fallbackAccountId: null,
          expectedAccountId: routerId,
          expectedFallbackAccountId: routerId,
        },
      })
    ).ok(),
  ).toBe(true);
  await chooseScope(page, 'All Projects');

  // Capacity: this Mac's cores and memory, a suggestion under each limit, and Gates at Once saved on blur.
  // The tests after this one share the daemon, so it goes back to the default of two gates.
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Capacity', exact: true })
    .click();
  await expect(page.getByText(/^\d+ cores · \d+ GB$/)).toBeVisible();
  await expect(page.getByText(/^Suggested for this Mac: \d+$/)).toHaveCount(2);
  // Cleanup, on the same page: what the cleanup of finished work has removed, and that the daemon has
  // looked for more since it started.
  await expect(page.getByText(/^\d+(\.\d)? (MB|GB) freed · \d+ items? removed$/)).toBeVisible();
  await expect(page.getByText(/^Looked .+ · \d+ folders? still in use$/)).toBeVisible();
  const gatesAtOnce = page.getByRole('textbox', { name: 'Gates at Once' });
  await expect(gatesAtOnce).toHaveValue('2');
  // The text says the number is a ceiling, and names the default the daemon really runs.
  await expect(
    page.getByText(/^The most at once, across all projects\..* Default 2;/),
  ).toBeVisible();
  const savedGates = async (): Promise<number> =>
    Capacity.parse(
      await (await request.get(`${daemonUrl}/settings/capacity`, { headers: auth })).json(),
    ).gateSlots;
  await gatesAtOnce.fill('3');
  await gatesAtOnce.blur();
  await expect.poll(savedGates).toBe(3);
  await gatesAtOnce.fill('2');
  await gatesAtOnce.blur();
  await expect.poll(savedGates).toBe(2);
});

test('pages a column of cards, and Auto-start starts the pulled task and skips its follower', async ({
  page,
  request,
}) => {
  const projectId = loopProjectId;
  const taskDrawer = page.getByRole('dialog', { name: 'Task' });
  const separateCopies = page.getByRole('radio', { name: 'Separate Copies' });
  const moveOpen = page.getByRole('dialog', { name: 'Move Open Tasks' });
  await selectProject(page, projectId);
  await page.goto('/board');
  await expectView(page, 'Board');

  // The new column is empty, so the Board folds it to a rail.
  await expect(page.getByRole('group', { name: 'Exploring, collapsed' })).toBeVisible();

  // A column draws its first page of cards and the next as its foot scrolls into view. The tasks go
  // again after, so the tests after this one see the board as it was.
  const paged: string[] = [];
  for (let i = 0; i < 30; i += 1) {
    const made = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
      headers: auth,
      data: { title: `Paged ${String(i)}`, acceptanceCriteria: ['none'], areas: ['greeting'] },
    });
    expect(made.ok()).toBe(true);
    paged.push(z.object({ id: z.string() }).parse(await made.json()).id);
  }
  const readyCards = page
    .getByRole('list', { name: 'Ready tasks' })
    .getByRole('button', { name: /^Paged \d+$/ });
  const showMore = page.getByRole('list', { name: 'Ready tasks' }).getByRole('button', {
    name: 'Show More',
  });
  await expect(showMore).toBeAttached();
  expect(await readyCards.count()).toBeLessThan(30);
  await showMore.scrollIntoViewIfNeeded();
  await expect(readyCards).toHaveCount(30);
  await expect(showMore).toHaveCount(0);
  for (const id of paged) {
    const removed = await request.post(`${daemonUrl}/tasks/${id}/remove`, { headers: auth });
    expect(removed.ok()).toBe(true);
  }

  // Auto-start: with the project's switch on, a free lane starts the top Ready task by itself, and the
  // Board, the drawer and the Factory say 10db started it. Every task left in Ready has run before, which
  // Auto-start passes over, so the one made here is the only one it can take. It is made while the project
  // works in Your Folder, where Auto-start never starts it: it starts once Move puts it in a copy.
  const projectRuns = async () =>
    (await activeRuns(request)).filter((run) => run.projectId === projectId);
  // A run still going would hold a lane, so each is stopped before the switch goes on.
  for (const run of await projectRuns())
    await request.post(`${daemonUrl}/workstreams/${run.id}/cancel`, { headers: auth });
  await expect.poll(async () => (await projectRuns()).length, { timeout: 60_000 }).toBe(0);
  await open(page, 'Settings');
  await chooseScope(page, 'This Project');
  const yourFolder = page.getByRole('radio', { name: /Your Folder/ });
  await yourFolder.focus();
  await yourFolder.press('Space');
  await expect(yourFolder).toBeChecked();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const PULLED = 'Start the pulled note';
  const pulledTask = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: PULLED, acceptanceCriteria: ['the note exists'], areas: ['greeting'] },
  });
  expect(pulledTask.ok()).toBe(true);
  // Off by default: the task waits in Ready until the switch goes on.
  const autoStart = page.getByRole('switch', { name: 'Auto-start' });
  await expect(autoStart).not.toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Tasks a Day' })).toHaveValue('10');
  await separateCopies.focus();
  await separateCopies.press('Space');
  await expect(separateCopies).toBeChecked();
  // Toggled from the keyboard: the sticky Unsaved bar can sit over the switch.
  await autoStart.focus();
  await autoStart.press('Space');
  await expect(autoStart).toBeChecked();
  await page.getByRole('button', { name: 'Save' }).click();
  // With the switch saved on, Settings counts what it leaves in Your Folder, and the Board's card says so.
  const leftInFolder = page.getByText(/Auto-start won't start \d+ tasks? set to Your folder\./);
  await expect(leftInFolder).toBeVisible();
  await open(page, 'Board');
  const pulledCard = page.getByRole('listitem', { name: PULLED, exact: true });
  // The card says it in short; why is in its description and its drawer.
  await expect(pulledCard.getByText('Auto-start skips it', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: PULLED, exact: true })).toHaveAccessibleDescription(
    /Auto-start won't start it in Your folder/,
  );
  expect((await projectRuns()).some((run) => run.taskTitle === PULLED)).toBe(false);
  await open(page, 'Settings');
  await chooseScope(page, 'This Project');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await moveOpen.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(moveOpen).toBeHidden();
  const pulledRun = async () => (await projectRuns()).find((run) => run.taskTitle === PULLED);
  await expect
    .poll(async () => (await pulledRun())?.pulledAt ?? null, { timeout: 60_000 })
    .not.toBeNull();
  await open(page, 'Board');
  await expect(page.getByRole('button', { name: PULLED, exact: true })).toHaveAccessibleDescription(
    /Started by the lane pull, allowed by this project's Auto-start setting\./,
  );
  await page.getByRole('button', { name: PULLED, exact: true }).click();
  await taskDrawer.getByRole('tab', { name: /Activity/ }).click();
  await expect(taskDrawer.getByText('Started by Auto-start', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(taskDrawer).toBeHidden();
  const pulledProject = await openProject(page);
  await expect(
    pulledProject
      .getByRole('button', { name: new RegExp(PULLED) })
      .first()
      .getByText('Auto-started', { exact: true }),
  ).toBeVisible();
  // A task whose prerequisite is not done is passed over, and its card says why: first that it waits for
  // the running one to finish, and, once that run is cancelled, that it was cancelled. Its description opens
  // with the line 10db writes on a prerequisite it files by itself, so its card's description also says how
  // deep in a chain of prerequisites it sits.
  const FOLLOWER = 'Follow the pulled note';
  const taskIdOf = z.object({ id: z.string() });
  const pulledId = taskIdOf.parse(await pulledTask.json()).id;
  const follower = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: {
      title: FOLLOWER,
      description: `Filed by 10db without an Inbox card: "${FOLLOWER}" is a prerequisite of the task "${PULLED}" (${pulledId}).`,
      acceptanceCriteria: ['the note is followed'],
      areas: ['greeting'],
      dependsOn: [pulledId],
    },
  });
  expect(follower.ok()).toBe(true);
  await open(page, 'Board');
  const followerCard = page.getByRole('listitem', { name: FOLLOWER, exact: true });
  await expect(followerCard.getByText(`After ${PULLED}`, { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: FOLLOWER, exact: true }),
  ).toHaveAccessibleDescription(/filed it as a prerequisite of another task/);
  // Off stops new starts and leaves the running task alone; it is stopped after, so later tests see a
  // quiet Factory.
  await open(page, 'Settings');
  await chooseScope(page, 'This Project');
  await autoStart.focus();
  await autoStart.press('Space');
  await expect(autoStart).not.toBeChecked();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const stillRunning = await pulledRun();
  expect(stillRunning?.pulledAt).not.toBeNull();
  expect(
    (
      await request.post(`${daemonUrl}/workstreams/${stillRunning?.id ?? ''}/cancel`, {
        headers: auth,
      })
    ).ok(),
  ).toBe(true);
  await expect.poll(async () => (await projectRuns()).length, { timeout: 60_000 }).toBe(0);
  const setAutoStart = async (on: boolean) => {
    const set = await request.patch(`${daemonUrl}/projects/${projectId}`, {
      headers: auth,
      data: { autoStart: on },
    });
    expect(set.ok()).toBe(true);
  };
  await setAutoStart(true);
  await open(page, 'Board');
  await expect(followerCard.getByText('Waits on a cancelled task', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: FOLLOWER, exact: true }).click();
  await expect(
    taskDrawer.getByText(`“${PULLED}” was cancelled, so nothing will finish it.`),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(taskDrawer).toBeHidden();
  expect((await projectRuns()).some((run) => run.taskTitle === FOLLOWER)).toBe(false);
  await setAutoStart(false);
});

/** Shows a Knowledge list's shelf, chosen in its first column's filter. */
async function showShelf(page: Page, column: string, shelf: 'Current' | 'Past'): Promise<void> {
  const filter = page.getByRole('button', { name: new RegExp(`^Filter (Past )?${column}$`) });
  await filter.click();
  const at = await filter.boundingBox();
  // The segment's radio is hidden under its label, which is what a click lands on.
  await page.locator('label', { hasText: new RegExp(`^${shelf}$`) }).click();
  await expect(filter).toHaveAccessibleName(
    shelf === 'Past' ? `Filter Past ${column}` : `Filter ${column}`,
  );
  // A shelf changes the rows alone: the filter stays open, under a button that has not moved.
  await expect(page.getByRole('radio', { name: shelf, exact: true })).toBeChecked();
  expect(await filter.boundingBox()).toEqual(at);
  await page.keyboard.press('Escape');
}

test('records, edits, retires and withdraws knowledge, and a reload loses nothing', async ({
  page,
}) => {
  // The loop test left the `e2e` project and one decision in it.
  await selectProject(page, loopProjectId);
  await page.goto('/board');
  await open(page, 'Knowledge');

  // A rule for the project, written by the builder, then edited: the old text moves to Past.
  await page.getByRole('button', { name: 'New Principle' }).click();
  const newPrinciple = page.getByRole('dialog', { name: 'New Principle' });
  await newPrinciple.getByLabel('Statement').fill('Never sleep in tests');
  // The radio is hidden under its label, which is what a click lands on.
  await newPrinciple.locator('label', { hasText: /^Rule$/ }).click();
  await newPrinciple.getByRole('button', { name: 'Save' }).click();
  await expect(newPrinciple).toBeHidden();
  const principles = page.getByRole('table', { name: 'Principles' });
  await expect(principles.getByText('Never sleep in tests')).toBeVisible();

  await chooseAction(
    page,
    principles.getByRole('button', { name: 'Actions for "Never sleep in tests"' }),
    'Edit',
  );
  const editPrinciple = page.getByRole('dialog', { name: 'Edit Principle' });
  await editPrinciple.getByLabel('Statement').fill('Tests never sleep');
  await editPrinciple.getByRole('textbox', { name: 'Where It Applies' }).click();
  await page.getByRole('option', { name: 'Greeting' }).click();
  await page.keyboard.press('Escape');
  await expect(editPrinciple.getByText('Agents get this for any work in Greeting.')).toBeVisible();
  await editPrinciple.getByRole('button', { name: 'Save' }).click();
  await expect(editPrinciple).toBeHidden();
  await expect(principles.getByRole('row', { name: /Tests never sleep.*Greeting/ })).toBeVisible();
  await expect(principles.getByText('Never sleep in tests')).toBeHidden();

  // A new principle on a current one's topic names what it replaces before anything is written.
  await page.getByRole('button', { name: 'New Principle' }).click();
  await newPrinciple.getByLabel('Statement').fill('Never sleep in tests');
  await newPrinciple.locator('label', { hasText: /^Rule$/ }).click();
  await newPrinciple.getByRole('button', { name: 'Save' }).click();
  await expectFullyShown(newPrinciple.getByText(/“Tests never sleep” has the same topic/));
  await newPrinciple.getByRole('button', { name: 'Cancel' }).click();
  await expect(newPrinciple).toBeHidden();

  await showShelf(page, 'Principle', 'Past');
  await expect(principles.getByText('Superseded')).toBeVisible();
  await expect(principles.getByText('Never sleep in tests')).toBeVisible();

  // Each version's provenance links to the other.
  await principles
    .getByRole('row', { name: /Never sleep in tests/ })
    .getByRole('button', { name: /^Open / })
    .click();
  const drawer = page.getByRole('dialog', { name: 'Principle' });
  await expect(drawer.getByText('The app')).toBeVisible();
  await drawer.getByRole('button', { name: 'Replaced by: Tests never sleep' }).click();
  await expect(
    drawer.getByRole('button', { name: 'Replaced: Never sleep in tests' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  // The older version cannot be removed: its dialog names the newest one.
  await chooseAction(
    page,
    principles.getByRole('button', { name: 'Actions for "Never sleep in tests"' }),
    'Remove',
  );
  const older = page.getByRole('dialog', { name: 'Remove Principle' });
  await expect(older.getByText(/has a newer version/)).toBeVisible();
  await expect(older.getByText('Tests never sleep')).toBeVisible();
  await older.getByRole('button', { name: 'Cancel' }).click();
  await expect(older).toBeHidden();

  // Retire the current one: it no longer applies, and says why.
  await showShelf(page, 'Principle', 'Current');
  await chooseAction(
    page,
    principles.getByRole('button', { name: 'Actions for "Tests never sleep"' }),
    'Remove',
  );
  const retire = page.getByRole('dialog', { name: 'Remove Principle' });
  await retire.getByRole('radio', { name: 'It No Longer Applies' }).check();
  await retire.getByRole('button', { name: 'Remove' }).click();
  await expect(retire.getByText('Say why.')).toBeVisible();
  await retire.getByLabel('Reason').fill('Fake timers make waiting free');
  await retire.getByRole('button', { name: 'Remove' }).click();
  await expect(retire).toBeHidden();
  await expect(principles.getByText('Tests never sleep')).toBeHidden();

  // A decision at the project, edited, then the edit withdrawn: the first answer is current again.
  await page.getByRole('tab', { name: 'Decisions' }).click();
  await page.getByRole('button', { name: 'New Decision' }).click();
  const record = page.getByRole('dialog', { name: 'New Decision' });
  await record.getByLabel('Question').fill('Which greeting style?');
  await record.getByLabel('Choice').fill('Howdy');
  await record.getByLabel('Rationale').fill('Friendly');
  await record.getByRole('button', { name: 'Record' }).click();
  await expect(record).toBeHidden();
  const decisions = page.getByRole('table', { name: 'Decisions' });
  await expect(decisions.getByText('Howdy')).toBeVisible();

  await chooseAction(
    page,
    decisions.getByRole('button', { name: 'Actions for "Which greeting style?"' }),
    'Edit',
  );
  const edit = page.getByRole('dialog', { name: 'Edit Decision' });
  await edit.getByLabel('Choice').fill('Hello');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(decisions.getByText('Hello', { exact: true })).toBeVisible();
  await expect(decisions.getByText('Howdy')).toBeHidden();

  await chooseAction(
    page,
    decisions.getByRole('button', { name: 'Actions for "Which greeting style?"' }),
    'Remove',
  );
  const withdraw = page.getByRole('dialog', { name: 'Remove Decision' });
  await expect(
    withdraw.getByText(/“Which greeting style\? → Howdy” becomes current again/),
  ).toBeVisible();
  await withdraw.getByLabel('Reason').fill('Hello is too formal');
  await withdraw.getByRole('button', { name: 'Remove' }).click();
  await expect(withdraw).toBeHidden();
  await expect(decisions.getByText('Howdy')).toBeVisible();
  await expect(decisions.getByText('Hello', { exact: true })).toBeHidden();

  // The tree narrows the lists to a part: a decision about the whole project is not in it, only counted.
  const tree = page.getByRole('tree', { name: /^Parts of / });
  await tree.getByText('Greeting', { exact: true }).click();
  await expect(decisions.getByText('Howdy')).toBeHidden();
  await page.getByRole('button', { name: /for the whole project$/ }).click();
  await expect(decisions.getByText('Howdy')).toBeVisible();
  await tree.getByText('All Decisions', { exact: true }).click();

  // The decision written through the API names no place, so tags are suggested for it. An account that can't answer
  // says so; an answer is ticked when it is sure, and saving it tags the record in place.
  await page.getByRole('button', { name: 'Suggest Tags' }).click();
  const suggested = page.getByRole('dialog', { name: 'Suggested Tags' });
  await expect(suggested.getByText(/^No suggestions came back/)).toBeVisible();
  await page.route(`${daemonUrl}/projects/*/tag-suggestions`, async (route) => {
    const listed = await page.request.get(
      `${daemonUrl}/projects/${loopProjectId}/knowledge?kind=decision`,
      { headers: auth },
    );
    const { items } = z.object({ items: z.array(z.unknown()) }).parse(await listed.json());
    await route.fulfill({
      json: {
        suggestions: items.map((record) => ({
          record,
          tags: { parts: ['src/greeting'], kinds: [], stages: [] },
          sure: true,
        })),
        tickSure: true,
        unavailable: null,
      },
    });
  });
  await suggested.getByRole('button', { name: 'Try Again' }).click();
  await suggested.getByRole('button', { name: 'Save 1 of 1' }).click();
  await expect(suggested).toBeHidden();
  await expect(page.getByRole('button', { name: 'Suggest Tags' })).toBeHidden();
  await tree.getByText('Greeting', { exact: true }).click();
  await expect(decisions.getByRole('row', { name: /Greeting/ })).toHaveCount(1);

  // The tree opens down to a file, and What Applies Here says why the decision reaches an agent working there.
  await page.getByRole('tab', { name: 'What Applies Here' }).click();
  const findPart = page.getByRole('textbox', { name: /^Find a part of / });
  await findPart.fill('greeting/readme');
  await tree.getByTitle('src/greeting/README.md').click();
  const applies = page.getByRole('region', { name: 'Applies', exact: true });
  await expect(applies.getByText('For src/greeting')).toBeVisible();
  // For a task the same tab says what its briefing holds.
  await page.getByRole('combobox', { name: 'Or a Task' }).click();
  await page.getByRole('option').first().click();
  await expect(page.getByText('Quoted in the briefing.')).toBeVisible();
  await findPart.fill('');
  await page.getByRole('tab', { name: 'Decisions' }).click();
  await tree.getByText('All Decisions', { exact: true }).click();

  // An area's records move to its folders when the area is removed, so no save loses one.
  const project = `${daemonUrl}/projects/${loopProjectId}`;
  const Projects = z.array(z.looseObject({ id: z.string(), areas: z.array(z.unknown()) }));
  const listed = Projects.parse(
    await (await page.request.get(`${daemonUrl}/projects`, { headers: auth })).json(),
  );
  const areas = listed.find(({ id }) => id === loopProjectId)?.areas ?? [];
  const added = await page.request.patch(project, {
    headers: auth,
    data: { areas: [...areas, { name: 'gate-checks', globs: ['evals/**'] }] },
  });
  expect(added.ok()).toBe(true);
  const filed = await page.request.post(`${project}/decisions`, {
    headers: auth,
    data: {
      scope: 'area',
      area: 'gate-checks',
      question: 'Who sets the eval bar?',
      choice: 'The builder',
      rationale: 'It is what a change is held to',
    },
  });
  expect(filed.ok()).toBe(true);
  const removed = await page.request.patch(project, { headers: auth, data: { areas } });
  expect(removed.ok()).toBe(true);
  await tree.getByTitle('evals', { exact: true }).click();
  await expect(decisions.getByRole('row', { name: /Who sets the eval bar.*Evals/ })).toBeVisible();
  await tree.getByText('All Decisions', { exact: true }).click();

  // An interview asks what the code can't say: a subject is found, its questions are answered with an option and in the
  // builder's own words, and what is kept of the drafts is saved as records.
  await page.getByRole('tab', { name: 'Interviews' }).click();
  await page.getByRole('button', { name: 'Find Interviews' }).first().click();
  const offered = page.getByRole('region', { name: 'How Greetings Are Written' });
  await offered.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('radio', { name: 'Always' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(
    page.getByRole('heading', { name: 'When is an exclamation mark fine?' }),
  ).toBeVisible();
  await page.getByLabel('Your answer in your own words').fill('Only when the news is good');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('In your words: “Only when the news is good”')).toBeVisible();
  await page
    .getByRole('region', { name: 'A greeting uses the person’s first name' })
    .getByRole('checkbox')
    .first()
    .uncheck();
  await page.getByRole('button', { name: 'Save 1' }).click();
  await expect(page.getByText(/^Saved 1 record from “How Greetings Are Written”/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Finished interviews' })).toContainText('1 saved');
  await page.getByRole('tab', { name: 'Principles' }).click();
  await expect(principles.getByText('Exclamation marks are kept for good news')).toBeVisible();
  await expect(principles.getByText('A greeting uses the person’s first name')).toBeHidden();

  // All Projects is a choice in the picker here: a rule written there starts as every project's, and the project's
  // own list has it too once the picker is back on the project.
  const switchTo = async (name: string): Promise<void> => {
    await page.getByRole('button', { name: /^Project: / }).click();
    await page.getByRole('option', { name }).click();
    await expect(
      page.getByRole('button', { name: `Project: ${name}. Switch project` }),
    ).toBeVisible();
  };
  await switchTo('All Projects');
  await page.getByRole('button', { name: 'New Principle' }).click();
  await newPrinciple.getByLabel('Statement').fill('Say the size first');
  await newPrinciple.locator('label', { hasText: /^Rule$/ }).click();
  await newPrinciple.getByRole('button', { name: 'Save' }).click();
  await expect(newPrinciple).toBeHidden();
  await expect(
    principles.getByRole('row', { name: /Say the size first.*(No runs since it was|e2e \d+%)/ }),
  ).toBeVisible();
  await switchTo('e2e');
  await expect(
    principles.getByRole('row', { name: /Say the size first.*All Projects/ }),
  ).toBeVisible();

  // Reopening the window loses nothing: every record, its state and its history.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Knowledge', level: 1 })).toBeVisible();
  const reloadedPrinciples = page.getByRole('table', { name: 'Principles' });
  await showShelf(page, 'Principle', 'Past');
  await expect(
    reloadedPrinciples.getByRole('row', { name: /Tests never sleep/ }).getByText('Retired'),
  ).toBeVisible();
  await expect(
    reloadedPrinciples.getByRole('row', { name: /Never sleep in tests/ }).getByText('Superseded'),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Decisions' }).click();
  const reloadedDecisions = page.getByRole('table', { name: 'Decisions' });
  await expect(reloadedDecisions.getByText('Howdy')).toBeVisible();
  await showShelf(page, 'Decision', 'Past');
  await expect(
    reloadedDecisions.getByRole('row', { name: /Hello/ }).getByText('Withdrawn'),
  ).toBeVisible();
});
