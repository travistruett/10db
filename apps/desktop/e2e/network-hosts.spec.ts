import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { daemonUrl } from './daemon-url';
import { E2E_REPO, E2E_TOKEN } from './paths';
import { selectProject } from './select-project';
import { createProject } from './shape-project';

async function ensureProject(request: APIRequestContext) {
  const headers = { Authorization: `Bearer ${E2E_TOKEN}` };
  const listed = await request.get(`${daemonUrl}/projects`, { headers, maxRetries: 2 });
  const projects: unknown = await listed.json();
  if (Array.isArray(projects) && projects.length > 0) return;
  const created = await request.post(`${daemonUrl}/projects`, {
    headers,
    data: {
      name: 'e2e',
      repoPath: E2E_REPO,
      gateCommand: 'true',
      areas: [{ name: 'greeting', globs: ['src/greeting/**'] }],
      handoffPct: 40,
      nudgePct: 50,
      delivery: 'local',
      workspaceMode: 'shared',
    },
  });
  expect(created.ok()).toBe(true);
}

async function expectAccessible(page: Page, label: string): Promise<void> {
  // Selenized's contrast is its own (docs/architecture/decisions/2026-10-28-selenized-exactly.md).
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .disableRules(['color-contrast'])
    .analyze();
  const found = results.violations.map(
    (v) => `${label}: ${v.id} (${v.help}) on ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  expect(found).toEqual([]);
}

const AUTH = { Authorization: `Bearer ${E2E_TOKEN}` };

const Pair = z.object({
  id: z.string(),
  name: z.string(),
  accountId: z.string(),
  fallbackAccountId: z.string().nullable(),
});

/**
 * Gives the project its own capped OpenRouter account as a Codex backup, so the Harness section shows the
 * Codex cards (only harnesses in use do). OpenRouter runs Codex, and the store refuses an uncapped
 * pay-as-you-go backup. Returns what puts the project back as it was.
 */
async function withCodexBackup(request: APIRequestContext): Promise<() => Promise<void>> {
  const projects = z
    .array(Pair)
    .parse(await (await request.get(`${daemonUrl}/projects`, { headers: AUTH })).json());
  // The app opens the first project the daemon lists.
  const project = projects[0];
  if (project === undefined) throw new Error('no project');
  const made = await request.post(`${daemonUrl}/accounts`, {
    headers: AUTH,
    data: { kind: 'openrouter', label: 'Router Hosts', monthlyCapUsd: 50 },
  });
  expect(made.ok()).toBe(true);
  const { account } = z.object({ account: z.object({ id: z.string() }) }).parse(await made.json());
  const patch = (data: object) =>
    request.patch(`${daemonUrl}/projects/${project.id}`, {
      headers: AUTH,
      data: {
        ...data,
        expectedAccountId: project.accountId,
        expectedFallbackAccountId: project.fallbackAccountId,
      },
    });
  expect((await patch({ fallbackAccountId: account.id, fallbackHarness: 'codex' })).ok()).toBe(
    true,
  );
  return async () => {
    const back = await request.patch(`${daemonUrl}/projects/${project.id}`, {
      headers: AUTH,
      data: {
        fallbackAccountId: project.fallbackAccountId,
        expectedAccountId: project.accountId,
        expectedFallbackAccountId: account.id,
      },
    });
    expect(back.ok()).toBe(true);
    expect(
      (await request.post(`${daemonUrl}/accounts/${account.id}/archive`, { headers: AUTH })).ok(),
    ).toBe(true);
  };
}

const SAVED_SEEN = '__savedSeen';

/**
 * Starts recording whether the save bar says Saved. The bar says it for a couple of seconds, and a poll
 * on a slow machine can miss that; the recorder cannot. Call it before the action that saves.
 */
async function recordSaved(page: Page): Promise<() => Promise<void>> {
  await page.evaluate((key) => {
    const mark = () => {
      const said = [...document.querySelectorAll('[role="status"]')].some(
        (el) => el.textContent.trim() === 'Saved',
      );
      if (said) Reflect.set(window, key, true);
    };
    Reflect.set(window, key, false);
    new MutationObserver(mark).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    mark();
  }, SAVED_SEEN);
  return async () => {
    await expect
      .poll(() => page.evaluate((key) => Reflect.get(window, key) === true, SAVED_SEEN))
      .toBe(true);
  };
}

// Core flow 10, with process-per-rigor.spec.ts: a setting the builder changes in Settings that changes
// what an agent may do, here which hosts a project's sandbox lets it reach.
test('a builder allows two hosts, is refused localhost and removes them', async ({
  page,
  request,
}) => {
  await ensureProject(request);
  const putBack = await withCodexBackup(request);
  try {
    await claudeIsInstalled(page);
    await page.addInitScript(() => {
      window.localStorage.setItem('mantine-color-scheme-value', 'dark');
    });
    await page.goto('/settings/network-hosts');
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
    const card = page.getByRole('main');
    await expect(card.getByText('No Hosts Allowed Yet')).toBeVisible();
    // The project's sandbox permissions sit above the hosts.
    await expect(page.getByRole('switch', { name: 'Allow Docker' })).toBeVisible();

    const field = page.getByRole('textbox', { name: 'Host' });
    for (const host of ['index.crates.io', 'static.crates.io']) {
      await field.fill(host);
      await page.getByRole('button', { name: 'Add Host' }).click();
      await expect(page.getByRole('listitem').filter({ hasText: host })).toBeVisible();
    }
    await expectAccessible(page, 'network hosts');

    await field.fill('localhost');
    await page.getByRole('button', { name: 'Add Host' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Allow localhost' })).toBeVisible();
    await expect(field).toHaveValue('localhost');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expectAccessible(page, 'network hosts refusal');

    for (const host of ['index.crates.io', 'static.crates.io']) {
      await page.getByRole('button', { name: `Remove ${host}` }).click();
      await expect(page.getByRole('listitem').filter({ hasText: host })).toHaveCount(0);
    }
    await expect(card.getByText('No Hosts Allowed Yet')).toBeVisible();

    // App Preview holds where the app runs and how its pictures are taken. Its fields wait for the save
    // bar, which shows only while Save would send something; Discard puts the field back.
    await page.goto('/settings/pages-and-pictures');
    const preview = page.getByRole('textbox', { name: 'Preview Command' });
    const unsaved = page.getByText('Unsaved changes');
    await expect(preview).toHaveValue('');
    await expect(unsaved).toHaveCount(0);
    await preview.fill('pnpm dev');
    await expect(unsaved).toBeVisible();
    await expectAccessible(page, 'app preview');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(preview).toHaveValue('');
    await expect(unsaved).toHaveCount(0);
    // A value saved with a trailing space leaves nothing unsaved, so leaving does not ask.
    await preview.fill('pnpm dev ');
    const savedPreview = await recordSaved(page);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await savedPreview();
    await expect(unsaved).toHaveCount(0);
    await page.getByRole('link', { name: 'Sharing' }).click();
    await expect(page).toHaveURL(/\/settings\/sharing$/);
    await expect(page.getByRole('dialog', { name: 'Discard Your Changes?' })).toHaveCount(0);

    // Sharing holds Pictures in Pull Requests and the Slack post; this daemon runs with Slack off. A page
    // of switches saves each at once, with no bar to press.
    const pictures = page.getByRole('switch', { name: 'Pictures in Pull Requests' });
    await expect(pictures).toBeVisible();
    const picturesOn = await pictures.isChecked();
    const savedPictures = await recordSaved(page);
    await pictures.click({ force: true });
    await savedPictures();
    await expect(unsaved).toHaveCount(0);
    await page.reload();
    await expect(pictures).toBeChecked({ checked: !picturesOn });
    await pictures.click({ force: true });
    await expect(pictures).toBeChecked({ checked: picturesOn });
    await expect(page.getByRole('switch', { name: 'Post Pictures to Slack' })).toBeDisabled();
    await expect(page.getByText('Slack is turned off in this copy of 10db.')).toBeVisible();
    await expectAccessible(page, 'sharing');

    // Put the preview command back for the specs that share this project.
    await page.getByRole('link', { name: 'App Preview' }).click();
    await preview.fill('');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(unsaved).toHaveCount(0);

    // Harness holds the builder's own Claude settings for the project's lanes, beside the Codex switches of
    // its backup. Text that isn't a JSON object is never saved; keys Claude Code doesn't list, and keys 10db
    // keeps, are named.
    await page.getByRole('link', { name: 'Harness', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/harness$/);
    const claude = page.getByRole('textbox', { name: 'Claude Settings' });
    await expect(claude).toHaveValue('');
    await claude.fill('{ "env": ');
    await expect(page.getByText(/^Not valid JSON/)).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Fix the fields marked in red.')).toBeVisible();
    // The error takes the place of "Unsaved changes"; Discard shows the edit is still unsaved.
    await expect(page.getByRole('button', { name: 'Discard', exact: true })).toBeVisible();
    const harness = { env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' }, sandbox: {}, notAKey: 1 };
    await claude.fill(JSON.stringify(harness));
    await expect(
      page.getByRole('alert').filter({ hasText: "Not in Claude Code's settings" }),
    ).toContainText('notAKey');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Set by 10db, so its value is used' }),
    ).toContainText('sandbox');
    // Code Mode's REPL tool is one the guard has no rule for, and the editor says what a lane does with it.
    await expect(
      page.getByRole('alert').filter({ hasText: "10db can't judge Code Mode's REPL tool yet" }),
    ).toContainText('skips each REPL call');
    // The Codex card lists the installed Codex's features with their stage and state. A feature 10db sets
    // for its guard can't be switched; one the builder switches is saved with the page.
    const codeMode = page.getByRole('switch', { name: 'code_mode', exact: true });
    await expect(codeMode).not.toBeChecked();
    await expect(page.getByText('under development')).toBeVisible();
    const hooks = page.getByRole('switch', { name: 'hooks', exact: true });
    await expect(hooks).toBeChecked();
    await expect(hooks).toBeDisabled();
    await codeMode.check({ force: true });
    await expect(page.getByText("1 switched for this project's Codex lanes.")).toBeVisible();
    await expectAccessible(page, 'harness settings');
    const savedHarness = await recordSaved(page);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await savedHarness();
    await page.reload();
    // The editor formats the text when it loses focus, and the text is kept as it was saved.
    await expect(claude).toHaveValue(JSON.stringify(harness, null, 2));
    await expect(codeMode).toBeChecked();
    await codeMode.uncheck({ force: true });
    await claude.fill('');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(unsaved).toHaveCount(0);
  } finally {
    await putBack();
  }
});

const Held = z.array(
  z.looseObject({
    id: z.string(),
    repoFile: z
      .looseObject({ settings: z.looseObject({ appStartCommand: z.string().nullable() }) })
      .optional(),
  }),
);

// A repository's make targets named for the three intents fill a new project's app commands, and Test in
// a Copy runs them in a throwaway copy and shows where it failed on the command's own row. A committed
// 10db.json wins over Settings for what it names.
test('a repository with make up, dev-login and copy-teardown fills the app commands', async ({
  page,
  request,
}) => {
  const makefile = [
    'up:',
    '\t@echo "no app here" >&2; exit 1',
    'dev-login:',
    '\t@echo /',
    'copy-teardown:',
    '\t@true',
    '',
  ].join('\n');
  const projectId = await createProject(request, 'app-commands', undefined, {
    Makefile: makefile,
  });
  await claudeIsInstalled(page);
  await selectProject(page, projectId);
  await page.goto('/settings/pages-and-pictures');
  await expect(page.getByRole('textbox', { name: 'App Start Command' })).toHaveValue('make up');
  await expect(page.getByRole('textbox', { name: 'Dev Login Command' })).toHaveValue(
    'make dev-login',
  );
  await expect(page.getByRole('textbox', { name: 'Copy Teardown Command' })).toHaveValue(
    'make copy-teardown',
  );
  await expect(page.getByRole('switch', { name: 'Copies Run Their Own App' })).toBeChecked();
  await expect(page.getByText('From Settings', { exact: true })).toHaveCount(3);
  await expectAccessible(page, 'app commands');

  // The command that runs needs only the shell, since the machine running the app may have no make. It
  // prints words its own text does not hold, so the field showing it can't stand in for its output.
  await page
    .getByRole('textbox', { name: 'App Start Command' })
    .fill("printf 'no app %s\\n' here >&2; exit 1");
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);

  await page.getByRole('button', { name: 'Test in a Copy' }).click();
  await expect(page.getByText(/^Failed in a copy .*: /).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('no app here').first()).toBeVisible();

  // What the file names is read-only here, and a Save leaves what Settings holds as it was. The file
  // counts once origin's base branch has it.
  const named = await createProject(
    request,
    'app-commands-file',
    undefined,
    {
      Makefile: makefile,
      '10db.json': JSON.stringify({
        actions: { app: { name: 'Start Stack', command: 'make serve' } },
      }),
    },
    'local',
    true,
  );
  await selectProject(page, named);
  await page.goto('/settings/pages-and-pictures');
  const start = page.getByRole('textbox', { name: 'App Start Command' });
  await expect(start).toHaveValue('make serve');
  await expect(start).not.toBeEditable();
  await expect(page.getByText('Start Stack, from 10db.json')).toBeVisible();
  await expect(page.getByText('From Settings', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('switch', { name: 'Copies Run Their Own App' })).toBeDisabled();
  await expectAccessible(page, 'app commands from 10db.json');
  await page.getByRole('textbox', { name: 'Dev Login Command' }).fill('make sign-in');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);
  const held = Held.parse(
    await (await request.get(`${daemonUrl}/projects`, { headers: AUTH })).json(),
  ).find((project) => project.id === named);
  expect(held?.repoFile?.settings.appStartCommand).toBe('make up');

  // A copy profile starts the copies itself, so the start command is the folder's alone, and Test in a Copy
  // needs none.
  const profiled = await createProject(
    request,
    'app-commands-profile',
    undefined,
    {
      Makefile: makefile,
      '10db.json': JSON.stringify({
        actions: {},
        copy: {
          compose: { files: ['compose.yml'], web: { service: 'proxy', port: 80 } },
          teardown: { name: 'Drop', command: 'true' },
        },
      }),
    },
    'local',
    true,
  );
  await selectProject(page, profiled);
  await page.goto('/settings/pages-and-pictures');
  await expect(start).toHaveValue('make up');
  await expect(page.getByText(/^For your folder only/)).toBeVisible();
  await start.fill('');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Test in a Copy' })).toBeEnabled();
  await expectAccessible(page, 'app commands with a copy profile');
});
