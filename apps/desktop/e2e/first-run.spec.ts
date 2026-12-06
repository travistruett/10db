import { join } from 'node:path';
import { expect } from '@playwright/test';
import { claudeIsInstalled } from './claude-is-installed';
import { test } from './routed-test';
import { expectAccessible } from './expect-accessible';
import { E2E_DIR } from './paths';
import { createProject, createRepository } from './shape-project';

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
  createRepository(REPO, {});
  await claudeIsInstalled(page);
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Welcome to 10db' })).toBeVisible();
  await expectAccessible(page, 'welcome');

  await page.getByRole('button', { name: 'Get Started' }).click();
  await expect(page.getByRole('heading', { name: 'Check Your Setup' })).toBeVisible();
  await expect(page.getByText(/^Tasks will run as /)).toBeVisible();
  await expectAccessible(page, 'check your setup');

  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('textbox', { name: 'Folder path' }).fill(REPO);
  await page.getByRole('textbox', { name: 'Folder path' }).press('Enter');
  // The areas are proposed from the repository's files and history before the form is complete.
  await expect(page.getByRole('group', { name: 'Area 1' })).toBeVisible();
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await expect(name).toBeVisible();
  await expectAccessible(page, 'add a project');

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
  await expect(page.getByRole('textbox', { name: 'Base Branch' })).toHaveValue('main');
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
  // The rows above the archived projects grow as each connection is read, moving Restore down the page,
  // so it is clicked once none is still loading.
  await expect(page.getByRole('button', { name: `Restore ${ARCHIVED}` })).toBeVisible();
  await expect(page.getByRole('status', { name: /^Loading / })).toHaveCount(0);
  await page.getByRole('button', { name: `Restore ${ARCHIVED}` }).click();
  await expect(page.getByRole('button', { name: `Restore ${ARCHIVED}` })).toHaveCount(0);
  await openSwitcher();
  await expect(archivedOption).toBeVisible();
});
