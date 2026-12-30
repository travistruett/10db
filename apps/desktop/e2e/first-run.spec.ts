import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EXPORT_LEAVES_OUT } from '@10db/contracts';
import { expect } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { expectAccessible } from './expect-accessible';
import { FIXTURE_APP_FILES } from './fixture-app';
import { daemonUrl } from './daemon-url';
import { E2E_DATA, E2E_DIR } from './paths';
import { runSeed } from './run-seed';
import { auth, createProject, createRepository } from './shape-project';

// Core flow 1: the first run through to a project on the Board. It runs before every other spec in its
// shard (files run in name order with one worker), because the first run shows only while the daemon
// has no project. The Board shows the first project by name, so this one sorts after the `e2e` project
// that loop.spec.ts and the specs after it use. It adds its project on a repository of its own: a
// repository is one project at most, and those specs add theirs on the shared one.
const PROJECT = 'e2e-first-run';
const REPO = join(E2E_DIR, 'first-run-repo');

// A second project on its own repository, archived and restored at the end of the flow.
const ARCHIVED = 'e2e-first-run-archive';

/** One pixel, as an image editor writes it: a whole PNG well under the icon cap. */
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
/** The sentence the builder reads when a file is refused as an icon, by the window or the daemon. */
const ICON_REFUSAL = 'Pick a PNG, JPEG or WebP under 256 KB';

test('a fresh install walks Welcome, the setup check and Add a project, and lands on the Board with the project', async ({
  page,
  request,
}) => {
  createRepository(REPO, FIXTURE_APP_FILES);
  await claudeIsInstalled(page);
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Welcome to 10db' })).toBeVisible();
  // A Mac with nothing on it can start from another Mac's export.
  await expect(page.getByRole('button', { name: 'Restore From Export' })).toBeVisible();
  await expectAccessible(page, 'welcome');

  await page.getByRole('button', { name: 'Get Started' }).click();
  await expect(page.getByRole('heading', { name: 'Check Your Setup' })).toBeVisible();
  await expect(page.getByText(/^Tasks will run as /)).toBeVisible();

  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('textbox', { name: 'Folder path' }).fill(REPO);
  await page.getByRole('textbox', { name: 'Folder path' }).press('Enter');
  // The areas are proposed from the repository's files and history before the form is complete.
  await expect(page.getByRole('group', { name: 'Area 1' })).toBeVisible();
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await expect(name).toBeVisible();

  // Where Tasks Work is asked after When Work Is Finished. Separate Copies comes first, recommended, and
  // Your Folder sits under Advanced, marked experimental. This repository has no GitHub remote, so it is
  // Commit Directly: until a gate command is typed copies can't land, and the form starts on Your Folder.
  const yourFolder = page.getByRole('radio', { name: /^Your Folder/ });
  const separateCopies = page.getByRole('radio', { name: /^Separate Copies/ });
  await expect(separateCopies).toContainText('Recommended');
  await expect(separateCopies).toBeDisabled();
  await expect(separateCopies).toContainText('Needs a gate command.');
  await expect(yourFolder).toHaveAttribute('aria-checked', 'true');
  await expect(yourFolder).toContainText('Experimental');
  await expect(yourFolder).toContainText(
    "Runs one task at a time in your own checkout, for a project that can't run in copies yet.",
  );
  // A gate command brings copies back on their own.
  await page.getByRole('textbox', { name: 'Gate Command' }).fill('true');
  await expect(separateCopies).toHaveAttribute('aria-checked', 'true');

  await name.fill(PROJECT);
  const create = page.getByRole('button', { name: 'Create Project' });
  await expect(create).toBeEnabled();
  await create.click();

  // Create returned at once and the step turned into the checklist: what 10db read shows while the app is
  // being proved. Continue (still there, so the run has not ended) leaves the first run.
  const firstChecklist = page.locator('[data-onboarding-state]');
  await expect(firstChecklist.getByText('Read the repository')).toBeVisible();
  await expect(firstChecklist.getByText(/drafted one from the above/).first()).toBeVisible();
  const keepGoing = firstChecklist.getByRole('button', { name: 'Continue', exact: true });
  await expect(keepGoing).toBeVisible();
  const posted = page.waitForResponse(
    (res) => res.request().method() === 'POST' && res.url().endsWith('/onboarding/background'),
  );
  await keepGoing.click();
  expect((await posted).status()).toBe(204);

  // The first run gives way to the app: the Board opens on the new project, and a reload keeps it.
  await expect(page.getByRole('heading', { name: 'Welcome to 10db' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Board', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.reload();
  await expect(page.getByRole('link', { name: 'Board', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { name: 'Welcome to 10db' })).toBeHidden();

  // The run goes on behind the Board: the sidebar's ring shows it and goes when the run ends. Its failure leaves no
  // mark there, only the Inbox item below and the Workbench's start page.
  const ring = page.getByRole('img', { name: 'Setting up the app' });
  await expect(ring).toBeVisible();
  await expect(ring).toHaveCount(0, { timeout: 120_000 });
  await page.goto('/settings/pages-and-pictures');
  const checklist = page.locator('[data-onboarding-state]');
  // The e2e daemon runs no browser, so the run ends at its start with one Inbox item; the checklist says where
  // it stopped and keeps the full sentence under Details.
  await expect(checklist.getByRole('alert')).toHaveText("The app didn't start in a copy.");
  await checklist.getByRole('button', { name: 'Details' }).click();
  await expect(checklist.getByText(/pictures need the sandbox's roots/)).toBeVisible();
  await page.goto('/inbox');
  const item = page.getByRole('button', { name: /Setting up e2e-first-run's app failed/ });
  await expect(item).toHaveCount(1);

  // A run that proved leaves a picture. No real run can here, so the run is seeded as proved, replacing its
  // Inbox item; Review opens the start page's checklist at the proof with its picture and what it worked out.
  const listed = await request.get(`${daemonUrl}/projects`, { headers: auth });
  const projects = z
    .array(z.looseObject({ id: z.string(), name: z.string() }))
    .parse(await listed.json());
  const projectId = projects.find((p) => p.name === PROJECT)?.id;
  runSeed(
    'seed-onboarding-proof',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({ projectId, pictureBase64: ONE_PIXEL_PNG.toString('base64') }),
  );
  await page.reload();
  await expect(page.getByRole('button', { name: /Setting up .* app failed/ })).toHaveCount(0);
  // A proof is a status: it is told in Activity and the start page, never the Inbox.
  await expect(page.getByRole('button', { name: /e2e-first-run's app is set up/ })).toHaveCount(0);
  // The start page is mounted with the checklist closed; its line opens the checklist through the address.
  await page.goto('/workbench');
  await expect(page.locator('[data-onboarding-state]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Review' }).click();
  await expect(page.locator('[data-onboarding-state]')).toBeVisible();
  const proof = page.locator('[data-onboarding-proof]');
  await expect(proof.getByRole('img', { name: "The app's first page, signed in" })).toBeVisible();
  await expect(proof.getByText('Nothing left after teardown')).toBeVisible();
  // Commit puts 10db.json in the folder's base, because this project commits directly, and closes the proof.
  await proof.getByRole('button', { name: 'Commit 10db.json' }).click();
  await expect(page.getByText('10db.json is committed to your folder.')).toBeVisible();
  expect(
    execFileSync('git', ['-C', REPO, 'show', 'main:10db.json'], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }),
  ).toContain('make up');
  // The proof is enough for copies to run the app: App Preview asks for nothing more and doesn't call it untried.
  await page.goto('/settings/pages-and-pictures');
  await expect(page.getByRole('switch', { name: 'Copies Run Their Own App' })).toBeChecked();
  await expect(
    page.getByText('On because setup started your app in a copy and nothing was left behind.'),
  ).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Copy Teardown Command' })).toHaveAttribute(
    'placeholder',
    'Not needed',
  );
  await expect(page.getByText(/hasn't been tried yet/)).toHaveCount(0);
  await page.goto('/inbox');
  await expect(page.getByRole('button', { name: /e2e-first-run's app is set up/ })).toHaveCount(0);

  // An icon uploaded in Settings > General shows in the switcher's tile, a reload keeps it, and Remove
  // brings the initials back. An SVG is refused by the window, and a file named as a PNG that is not
  // one is refused by the daemon, each with the same sentence.
  const switcherTile = page
    .getByRole('button', { name: /^Project: .*\. Switch project$/ })
    .locator('img');
  const refusal = page.getByRole('alert').filter({ hasText: ICON_REFUSAL });
  const iconInput = page.locator('input[type=file]');
  await page.goto('/settings/general');
  // The choice made in setup is the project's Where Tasks Work, and its guide opens from the page's header.
  await expect(page.getByRole('radio', { name: 'Separate Copies' })).toBeChecked();
  // Copies under Commit Directly land on the base branch, which setup took from the repository.
  await expect(page.locator('input[aria-label="Base Branch"]')).toHaveValue('main');
  // Setting flaky test files aside is off until a number is saved, and stays saved.
  const quarantine = page.getByRole('textbox', { name: 'Quarantine Flaky Tests After' });
  await expect(quarantine).toHaveValue('');
  await quarantine.fill('3');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(quarantine).toHaveValue('3');
  await page.getByRole('button', { name: 'How Your Folder and Separate Copies Work' }).click();
  await expect(page.getByRole('dialog').getByText('Several copies at once')).toBeVisible();
  await page.getByRole('button', { name: 'Got It' }).click();
  await iconInput.setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: ONE_PIXEL_PNG });
  await expect(page.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  await expect(switcherTile).toBeVisible();
  await page.reload();
  await expect(switcherTile).toBeVisible();
  await iconInput.setInputFiles({
    name: 'icon.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  });
  await expect(refusal).toBeVisible();
  const refused = page.waitForResponse(
    (res) => res.request().method() === 'PUT' && /\/projects\/[^/]+\/icon$/.test(res.url()),
  );
  await iconInput.setInputFiles({
    name: 'not-a-picture.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not a picture'),
  });
  expect((await refused).status()).toBe(400);
  await expect(refusal).toBeVisible();
  await expect(switcherTile).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(switcherTile).toHaveCount(0);
  await expect(
    page
      .getByRole('button', { name: /^Project: .*\. Switch project$/ })
      .getByText('E2', { exact: true }),
  ).toBeVisible();

  // Archiving a project takes it out of the switcher; Restore in Settings > Overview brings it back.
  await createProject(request, ARCHIVED);
  const archivedOption = page.getByRole('option', { name: new RegExp(ARCHIVED) });
  const openSwitcher = async () => {
    await page.getByRole('button', { name: /^Project: .*\. Switch project$/ }).click();
  };
  await page.reload();
  await openSwitcher();
  await archivedOption.click();
  await page.goto('/settings/general');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Board', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await openSwitcher();
  // Anchored: the archived project's name starts with this one's.
  await expect(page.getByRole('option', { name: new RegExp(`^${PROJECT} `) })).toBeVisible();
  await expect(archivedOption).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto('/settings/overview');
  // Every row above the archived projects holds its loaded height while it reads, so Restore stays put;
  // it is clicked once none is still loading.
  await expect(page.getByRole('button', { name: `Restore ${ARCHIVED}` })).toBeVisible();
  await expect(page.getByRole('status', { name: /^Loading / })).toHaveCount(0);
  await page.getByRole('button', { name: `Restore ${ARCHIVED}` }).click();
  await expect(page.getByRole('button', { name: `Restore ${ARCHIVED}` })).toHaveCount(0);
  await openSwitcher();
  await expect(archivedOption).toBeVisible();
  await page.keyboard.press('Escape');

  // Export Data writes one file into the folder picked while 10db runs, beside what the file leaves out.
  const exportDir = join(E2E_DIR, 'export');
  mkdirSync(exportDir, { recursive: true });
  await page.goto('/settings/backups');
  for (const leftOut of EXPORT_LEAVES_OUT)
    await expect(page.getByRole('listitem').filter({ hasText: leftOut })).toBeVisible();
  await page.getByRole('button', { name: 'Export Data' }).click();
  await page.getByRole('textbox', { name: 'Folder' }).fill(exportDir);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const written = page.getByRole('status').filter({ hasText: 'Exported to ' });
  await expect(written).toBeVisible();
  const file = (await written.innerText()).replace('Exported to ', '');
  expect(existsSync(file)).toBe(true);

  // Restoring it here, where there is data, asks first; Cancel changes nothing.
  await page.getByRole('button', { name: 'Restore From Export' }).click();
  await page.getByRole('textbox', { name: 'Export file' }).fill(file);
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Replace Everything in 10db?' });
  await expect(confirm).toContainText("10db's backups folder");
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();

  // A repository that moved is said on its project's Board, which takes the new folder.
  const moved = `${REPO}-moved`;
  renameSync(REPO, moved);
  await page.goto('/board');
  await openSwitcher();
  await page.getByRole('option', { name: new RegExp(`^${PROJECT} `) }).click();
  const gone = page.getByRole('alert').filter({ hasText: "repository isn't here" });
  await expect(gone).toContainText(REPO);
  await gone.getByRole('button', { name: 'Choose New Folder' }).click();
  await page.getByRole('textbox', { name: 'Folder' }).fill(moved);
  await page.getByRole('button', { name: 'Use This Folder' }).click();
  await expect(gone).toHaveCount(0);
});
