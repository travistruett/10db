import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT_CLIENT_HEADER, AgentClient } from '@10db/contracts';
import { expect, type APIRequestContext } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { toolsAreInstalled } from './claude-is-installed';
import { expectAccessible } from './expect-accessible';
import { E2E_DATA, E2E_DIR, E2E_TOKEN } from './paths';
import { runSeed } from './run-seed';
import { test } from './routed-test';
import { auth } from './shape-project';

// Activity against the real daemon: abandoning a batch whose branch holds nothing makes 10db delete the branch
// and post one notice. It shows in the Factory's Activity drawer, and neither Open's count nor the rail's badge moves. It runs in a
// project of its own, on its own repository, with one batch seeded the way a real start would leave it.

const PROJECT_NAME = 'e2e-activity';
const REPO = join(E2E_DIR, 'activity-repo');
const BRANCH = '10db/activity-e2e';
const BATCH_TITLE = 'Say goodbye';
const NOTICE_LINE = `"${BATCH_TITLE}" given up: ${BRANCH} deleted`;

const Attention = z.object({ since: z.string().nullable() });
const Created = z.looseObject({ id: z.string() });
const Page_ = z.looseObject({ total: z.number() });
const Notices = z.object({
  rows: z.array(z.looseObject({ line: z.string(), body: z.string() })),
});
const OpenCards = z.array(z.looseObject({ id: z.string(), projectId: z.string() }));
const Batches = z.array(z.looseObject({ id: z.string(), title: z.string() }));

let projectId = '';

/** A disposable repository, its git config from nowhere but itself, with the batch's branch cut at `HEAD`. */
function createRepository(): void {
  // A retry runs this again, on the repository the first attempt left.
  rmSync(REPO, { recursive: true, force: true });
  mkdirSync(REPO, { recursive: true });
  const globalConfig = join(E2E_DIR, 'activity-gitconfig');
  writeFileSync(globalConfig, '');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: globalConfig,
  };
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: REPO, env, encoding: 'utf8' }).trim();
  git('init', '-b', 'main');
  git('config', 'maintenance.auto', 'false');
  git('config', 'gc.auto', '0');
  git('config', 'receive.autogc', 'false');
  git('config', 'user.email', 'e2e@10db.invalid');
  git('config', 'user.name', '10db e2e');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(REPO, 'README.md'), '# activity e2e\n');
  git('add', 'README.md');
  git('commit', '-m', 'Initial commit');
  // The batch's branch holds no commits beyond HEAD.
  git('branch', BRANCH);
}

const head = (): string =>
  execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: REPO,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '' },
  }).trim();

async function seedProject(request: APIRequestContext): Promise<string> {
  createRepository();
  const created = await request.post(`${daemonUrl}/projects`, {
    headers: auth,
    data: {
      name: PROJECT_NAME,
      repoPath: REPO,
      gateCommand: 'true',
      areas: [{ name: 'docs', globs: ['**'] }],
      handoffPct: 40,
      nudgePct: 50,
      delivery: 'pull_request',
      workspaceMode: 'shared',
    },
  });
  expect(created.ok()).toBe(true);
  const id = Created.parse(await created.json()).id;
  const task = await request.post(`${daemonUrl}/projects/${id}/tasks`, {
    headers: auth,
    data: { title: BATCH_TITLE, acceptanceCriteria: ['it is done'], areas: ['docs'] },
  });
  expect(task.ok()).toBe(true);
  // Starting a real batch needs a GitHub origin and a signed-in gh, so the batch is written into the idle
  // daemon's database, on the branch and base commit a start would have cut.
  runSeed(
    'seed-worktree-batches',
    join(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId: id,
      open: [
        {
          taskId: Created.parse(await task.json()).id,
          title: BATCH_TITLE,
          // Held, so no lane picks it up and fails it into a card of its own.
          state: 'HELD',
          branch: BRANCH,
          baseSha: head(),
        },
      ],
    }),
  );
  return id;
}

async function openTotal(request: APIRequestContext): Promise<number> {
  const response = await request.get(
    `${daemonUrl}/inbox/page?state=open&pageSize=1&project=${projectId}`,
    { headers: auth, maxRetries: 2 },
  );
  return Page_.parse(await response.json()).total;
}

async function openCardIds(request: APIRequestContext): Promise<string[]> {
  const response = await request.get(`${daemonUrl}/inbox?state=OPEN`, {
    headers: auth,
    maxRetries: 2,
  });
  return OpenCards.parse(await response.json())
    .filter((card) => card.projectId === projectId)
    .map((card) => card.id);
}

async function noticeBodies(request: APIRequestContext): Promise<string[]> {
  const response = await request.get(`${daemonUrl}/activity/page?project=${projectId}`, {
    headers: auth,
    maxRetries: 2,
  });
  return Notices.parse(await response.json())
    .rows.filter((row) => row.line === NOTICE_LINE)
    .map((row) => row.body);
}

test.beforeAll(async ({ request }) => {
  projectId = await seedProject(request);
});

test('a deleted empty branch shows in the Factory Activity drawer, and Open and the badge do not move', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // The rail's badge also counts 10db's own cards, one for each tool the system check does not find; with
  // every tool found it is the daemon's count.
  await toolsAreInstalled(page);
  await page.goto(`/inbox?project=${projectId}`);
  const badge = page.getByRole('navigation').getByRole('link', { name: /^Inbox/ });
  const badgeText = async (): Promise<string> =>
    (await badge.getByText(/open cards?/i).count()) === 0
      ? ''
      : await badge.getByText(/open cards?/i).innerText();
  const settled = await badgeText();

  const openBefore = await openTotal(request);
  const cardsBefore = await openCardIds(request);

  const batches = Batches.parse(
    await (
      await request.get(`${daemonUrl}/projects/${projectId}/batches`, {
        headers: auth,
        maxRetries: 2,
      })
    ).json(),
  );
  const batch = batches.find((entry) => entry.title === BATCH_TITLE);
  expect(batch).toBeDefined();
  const abandoned = await request.post(`${daemonUrl}/batches/${batch?.id ?? ''}/abandon`, {
    headers: auth,
  });
  expect(abandoned.ok()).toBe(true);
  await expect.poll(() => noticeBodies(request), { timeout: 30_000 }).toHaveLength(1);

  // The notice is in the Factory's Activity drawer; the Inbox never lists it.
  await page.goto(`/factory?project=${projectId}`);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const noticeDrawer = page.getByRole('dialog', { name: 'Activity' });
  const noticeRow = noticeDrawer.getByRole('button', { name: new RegExp(NOTICE_LINE) });
  await expect(noticeRow).toBeVisible();
  await noticeRow.click();
  // It opens under its row, and the list stays.
  await expect(page.getByTestId('activity-content')).toContainText(
    `The branch ${BRANCH} held no commits beyond main`,
  );
  await expect(noticeRow).toBeVisible();
  await expectAccessible(page, 'factory, activity');

  // A press on the page beside the drawer closes it.
  await page.mouse.click(300, 850);
  await expect(noticeDrawer).toBeHidden();

  // The abandon notice reports no decision, so Decided For You leaves it out, in the drawer and in the daemon's page.
  const decided = await request.get(
    `${daemonUrl}/activity/page?project=${projectId}&decided=true`,
    { headers: auth, maxRetries: 2 },
  );
  expect(
    Notices.parse(await decided.json()).rows.filter((row) => row.line === NOTICE_LINE),
  ).toHaveLength(0);
  await page.goto(`/factory?project=${projectId}`);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Activity' });
  await expect(drawer.getByRole('button', { name: new RegExp(NOTICE_LINE) })).toBeVisible();
  const shown = drawer.getByRole('radiogroup', { name: 'Show' });
  await shown.locator('label', { hasText: 'Decided For You' }).click();
  await expect(drawer.getByRole('button', { name: new RegExp(NOTICE_LINE) })).toHaveCount(0);

  expect(await openTotal(request)).toBe(openBefore);
  expect(await openCardIds(request)).toEqual(cardsBefore);
  expect(await badgeText()).toBe(settled);
});

const Projects = z.array(
  z.looseObject({
    id: z.string(),
    hazards: z.array(z.looseObject({ name: z.string(), globs: z.array(z.string()) })),
  }),
);

test('an agent’s change of a setting shows its old and new value under Agents, and Undo puts the old one back', async ({
  page,
  request,
}) => {
  const schemaFiles = async (): Promise<string[] | undefined> => {
    const response = await request.get(`${daemonUrl}/projects`, { headers: auth, maxRetries: 2 });
    return Projects.parse(await response.json())
      .find((project) => project.id === projectId)
      ?.hazards.find((hazard) => hazard.name === 'schema')?.globs;
  };
  const setHazard = async (headers: Record<string, string>, globs: string[]): Promise<void> => {
    const response = await request.patch(`${daemonUrl}/projects/${projectId}`, {
      headers,
      data: { hazards: [{ name: 'schema', globs, commands: [] }] },
    });
    expect(response.ok()).toBe(true);
  };
  await setHazard(auth, ['db/**']);
  // Without the window's own header the caller is an agent, whatever token it holds. It may only add to a hazard.
  await setHazard(
    {
      Authorization: `Bearer ${E2E_TOKEN}`,
      [AGENT_CLIENT_HEADER]: AgentClient.ClaudeCode,
    },
    ['db/**', 'sql/**'],
  );
  expect(await schemaFiles()).toEqual(['db/**', 'sql/**']);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/factory?project=${projectId}`);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Activity' });
  const change = drawer.getByRole('button', {
    name: /An agent changed Hazards: schema: db\/\*\* → db\/\*\*, sql\/\*\*/,
  });
  await expect(change).toBeVisible();
  const shown = drawer.getByRole('radiogroup', { name: 'Show' });
  await shown.locator('label', { hasText: 'Decided For You' }).click();
  await expect(change).toHaveCount(0);
  await shown.locator('label', { hasText: 'Agents' }).click();
  await expect(change).toContainText('Says it is Claude Code');
  await change.click();
  await drawer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(drawer.getByText('Undone', { exact: true })).toBeVisible();
  expect(await schemaFiles()).toEqual(['db/**']);
});

const UpdateRows = z.object({
  updates: z.array(z.looseObject({ key: z.string(), kind: z.string(), unread: z.boolean() })),
});

/** Whether the project's Migrations row in Updates is unread; undefined while it has none. */
async function migrationsUnread(request: APIRequestContext): Promise<boolean | undefined> {
  const response = await request.get(`${daemonUrl}/updates`, { headers: auth, maxRetries: 2 });
  return UpdateRows.parse(await response.json()).updates.find(
    (update) => update.key === `watchpoint:${projectId}:migrations`,
  )?.unread;
}

/** A finished run of each task whose change matched the Migrations watchpoint. */
function seedMigrations(
  readings: readonly {
    taskId: string;
    change: 'risky' | 'additive';
    path: string;
    /** What a reviewer cleared it with, for a watchpoint set to Review. */
    cleared?: string;
  }[],
): void {
  runSeed('seed-watchpoint-readings', join(E2E_DATA, '10db.sqlite'), JSON.stringify({ readings }));
}

async function createTask(request: APIRequestContext, title: string): Promise<string> {
  const task = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title, acceptanceCriteria: ['it is done'], areas: ['docs'] },
  });
  expect(task.ok()).toBe(true);
  return Created.parse(await task.json()).id;
}

test('a watchpoint’s matches are one row under Updates: opening it reads it, a new match brings it back, and a fix is filed from it', async ({
  page,
  request,
}) => {
  // The night report's file is saved on request and posts nothing.
  const openBefore = await openTotal(request);
  const saved = await request.get(`${daemonUrl}/night-report?save=true`, {
    headers: auth,
    maxRetries: 2,
  });
  expect(saved.ok()).toBe(true);
  const response = await request.get(`${daemonUrl}/activity/page`, {
    headers: auth,
    maxRetries: 2,
  });
  expect(
    Notices.parse(await response.json()).rows.filter((row) =>
      row.line.startsWith('Night report: '),
    ),
  ).toHaveLength(0);

  seedMigrations([
    {
      taskId: await createTask(request, 'Add the greeting table'),
      change: 'additive',
      path: 'db/migrations/0001_greeting.sql',
    },
  ]);
  seedMigrations([
    {
      taskId: await createTask(request, 'Drop the legacy column'),
      change: 'risky',
      path: 'db/migrations/0002_drop_legacy.sql',
    },
  ]);
  expect(await migrationsUnread(request)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 900 });
  await toolsAreInstalled(page);
  await page.goto(`/inbox?project=${projectId}`);
  const tabs = page.getByRole('radiogroup', { name: 'Inbox list' });
  await tabs.locator('label', { hasText: 'Updates' }).click();
  await expect(page.getByRole('heading', { name: 'Updates', level: 1 })).toBeVisible();
  // Two tasks matched, and they are one row that names the latest.
  const row = page.getByRole('option', { name: /Migrations · 2 tasks/ });
  await expect(row).toContainText('Latest: Drop the legacy column');
  await row.click();
  await expect.poll(() => migrationsUnread(request)).toBe(false);
  await expect(row.getByRole('img', { name: 'Unread' })).toHaveCount(0);
  await expect(page.getByText('All read', { exact: true })).toBeVisible();
  // Nothing waits on the builder, so the count of decisions never moved.
  expect(await openTotal(request)).toBe(openBefore);

  // The newest task is open with its file; the earlier one is folded.
  await expect(page.getByText('db/migrations/0002_drop_legacy.sql')).toBeVisible();
  await expect(page.getByText('db/migrations/0001_greeting.sql')).toBeHidden();
  await page.getByRole('button', { name: 'View Changes' }).click();
  const changes = page.getByRole('dialog', { name: 'Migrations in Drop the legacy column' });
  await expect(changes.getByText('added line 1: select 1;')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(changes).toBeHidden();
  await expectAccessible(page, 'inbox, updates');
  await page.screenshot({ path: join(E2E_DIR, 'updates-watchpoint.png') });

  // Mark Unread keeps it unread while it is on show, and Mark All Read clears the list.
  await page.getByRole('button', { name: 'Mark Unread' }).click();
  await expect(row.getByRole('img', { name: 'Unread' })).toBeVisible();
  await expect.poll(() => migrationsUnread(request)).toBe(true);
  await page.getByRole('button', { name: 'Mark All Read' }).click();
  await expect.poll(() => migrationsUnread(request)).toBe(false);

  // A fix is filed with the builder's words, and its task opens from here.
  await page.getByRole('button', { name: 'File a Fix' }).click();
  await page
    .getByRole('textbox', { name: 'What needs fixing' })
    .fill('Keep the column one more week.');
  await page.getByRole('button', { name: 'File the Fix' }).click();
  await page.getByRole('button', { name: 'View the Fix' }).click();
  const drawer = page.getByRole('dialog', { name: 'Task' });
  await expect(drawer.getByText('Keep the column one more week.').first()).toBeVisible();
  await page.goBack();
  await expect(drawer).toBeHidden();

  // Another task's match turns the row unread again, and it says so from Decisions too.
  await tabs.locator('label', { hasText: 'Decisions' }).click();
  seedMigrations([
    {
      taskId: await createTask(request, 'Index the greetings'),
      change: 'additive',
      path: 'db/migrations/0003_index.sql',
    },
  ]);
  expect(await migrationsUnread(request)).toBe(true);
  await page.reload();
  await expect(tabs.locator('label', { hasText: /^Updates\d+$/ })).toBeVisible();
  await tabs.locator('label', { hasText: 'Updates' }).click();
  await expect(page.getByRole('option', { name: /Migrations · 3 tasks/ })).toContainText(
    'Latest: Index the greetings',
  );

  // Its settings are one click away, opened on this watchpoint.
  await page.getByRole('button', { name: 'Edit Watchpoint' }).click();
  await expect(page.getByRole('dialog', { name: 'Watchpoint Migrations' })).toBeVisible();
});

test('a watched change opens in Activity to its files and its reviewer’s words, and its task opens over it', async ({
  page,
  request,
}) => {
  seedMigrations([
    {
      taskId: await createTask(request, 'Count the greetings'),
      change: 'additive',
      path: 'db/migrations/0004_count.sql',
      cleared: 'Adds one nullable column.',
    },
  ]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/factory?project=${projectId}`);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Activity' });
  // The row says what happened, over the task it happened to.
  const row = drawer.getByRole('button', { name: /^Touched Migrations\s*Count the greetings/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(drawer.getByText('Reviewer cleared it')).toBeVisible();
  await expect(drawer.getByText('Adds one nullable column.')).toBeVisible();
  await expect(drawer.getByRole('list', { name: 'Files under Migrations' })).toContainText(
    'migrations/0004_count.sql',
  );
  await page.screenshot({ path: join(E2E_DIR, 'activity-watched-change.png') });
  await drawer.getByRole('button', { name: 'View Changes' }).click();
  const changes = page.getByRole('dialog', { name: 'Count the greetings' });
  await expect(changes.getByText('added line 1: select 1;')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(changes).toBeHidden();

  // The task opens over Activity, and closing it comes back to the open row.
  await drawer.getByRole('button', { name: 'View Task' }).click();
  const task = page.getByRole('dialog', { name: 'Task' });
  await expect(task.getByText('Count the greetings').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(task).toBeHidden();
  await expect(drawer.getByText('Adds one nullable column.')).toBeVisible();
});

test('a Radar run that ends without a report is a notice in Activity, never a card in Open', async ({
  request,
}) => {
  const openBefore = await openTotal(request);
  const cardsBefore = await openCardIds(request);
  const started = await request.post(`${daemonUrl}/radar/runs`, {
    headers: auth,
    data: { text: 'Anything new?', projects: { ids: [projectId] } },
  });
  expect(started.ok()).toBe(true);
  const failedLines = async (): Promise<string[]> => {
    const response = await request.get(`${daemonUrl}/activity/page?project=${projectId}`, {
      headers: auth,
      maxRetries: 2,
    });
    return Notices.parse(await response.json())
      .rows.filter((row) => row.line.startsWith('Radar run failed: '))
      .map((row) => row.line);
  };
  await expect.poll(failedLines, { timeout: 60_000 }).toHaveLength(1);
  expect(await openTotal(request)).toBe(openBefore);
  expect(await openCardIds(request)).toEqual(cardsBefore);
});

const DECISION_LINE = 'The later task yielded its claim on docs';
const DECIDED_ROWS = z.object({
  rows: z.array(z.looseObject({ seq: z.number(), line: z.string() })),
});

test('a decision and its undo show in Settings › Decisions › Rules, in the project they were made in', async ({
  page,
  request,
}) => {
  runSeed(
    'seed-claim-deadlock-decision',
    join(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, line: DECISION_LINE }),
  );
  const decided = DECIDED_ROWS.parse(
    await (
      await request.get(`${daemonUrl}/activity/page?project=${projectId}&decided=true`, {
        headers: auth,
        maxRetries: 2,
      })
    ).json(),
  );
  const seq = decided.rows.find((row) => row.line === DECISION_LINE)?.seq;
  expect(seq).toBeDefined();
  const undone = await request.post(`${daemonUrl}/activity/${String(seq)}/undo`, {
    headers: auth,
  });
  expect(undone.ok()).toBe(true);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings/decisions?tab=rules');
  // The combobox role and an exact name: the sidebar's project switcher and the settings scope switch also
  // carry "Project" in their labels, and the select's option list is a listbox with the same label.
  await page.getByRole('combobox', { name: 'Project', exact: true }).click();
  await page.getByRole('option', { name: PROJECT_NAME }).click();
  // One decided and one undone: the row's two counts, then nothing sent up and nothing in either week
  // but this one.
  const row = page.getByRole('row', { name: /A claim deadlock, ended by the later task yielding/ });
  await expect(row.getByRole('cell')).toHaveText([
    'A claim deadlock, ended by the later task yielding',
    '1',
    '1',
    '0',
    '1',
    '0',
  ]);

  // A second undo of the same rule in the project switches it to asking: the Activity icon shows its dot until
  // the panel opens. An ordinary decision, a notice and the first undo above raised none.
  const attention = async (): Promise<string | null> =>
    Attention.parse(
      await (
        await request.get(`${daemonUrl}/activity/attention`, { headers: auth, maxRetries: 2 })
      ).json(),
    ).since;
  expect(await attention()).toBeNull();
  const secondLine = `${DECISION_LINE} again`;
  runSeed(
    'seed-claim-deadlock-decision',
    join(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, line: secondLine }),
  );
  const again = DECIDED_ROWS.parse(
    await (
      await request.get(`${daemonUrl}/activity/page?project=${projectId}&decided=true`, {
        headers: auth,
        maxRetries: 2,
      })
    ).json(),
  );
  const secondSeq = again.rows.find((row) => row.line === secondLine)?.seq;
  expect(secondSeq).toBeDefined();
  expect(
    (await request.post(`${daemonUrl}/activity/${String(secondSeq)}/undo`, { headers: auth })).ok(),
  ).toBe(true);
  expect(await attention()).not.toBeNull();

  await page.goto(`/factory?project=${projectId}`);
  const button = page.getByRole('button', { name: 'Activity, something changed' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole('dialog', { name: 'Activity' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Activity', exact: true })).toBeVisible();
  await expect.poll(attention).toBeNull();
});
