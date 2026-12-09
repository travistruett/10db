import { expect, type Page } from '@playwright/test';

/** Opens Sessions and starts a New Plan; the panel is open and empty. */
export async function openNewPlan(page: Page): Promise<void> {
  await page.goto('/sessions');
  await startNewPlan(page);
}

/**
 * Starts a New Plan on the page that is open with ⌘⇧N, which works whatever the screen shows: an open Plan
 * panel folds the Sessions panel, and its New menu with it.
 */
export async function startNewPlan(page: Page): Promise<void> {
  // The key finds a project to open the tab in only once the projects are read.
  await expect(page.getByRole('button', { name: /^Project: / })).toBeVisible();
  await expect(page.getByRole('main')).toBeVisible();
  // Sessions writes the session it falls back to into the address once it has chosen one, and that write
  // replaces whatever the address holds by then, so a key pressed before it can be undone by it.
  await expect(page).toHaveURL(/\/sessions\?(chat|fresh)=/);
  // The screen hears its keys once it has mounted them, so the press is repeated until the fresh Plan session is
  // open: its address names a fresh tab and its Plan panel shows. Either alone proves nothing, since the panel
  // can belong to the session the address still names.
  await expect(async () => {
    await page.keyboard.press('Meta+Shift+n');
    await expect(page).toHaveURL(/\/sessions\?fresh=/, { timeout: 2000 });
    await expect(page.getByRole('complementary', { name: 'Plan Tasks' })).toBeVisible({
      timeout: 2000,
    });
  }).toPass();
}

/**
 * Sends a line from a session's composer, once it would go. Send is off while the window is looking for the
 * daemon again (a health check the busy daemon answered late, "Reconnecting… your message stays here."), and
 * Enter pressed then sends nothing.
 */
export async function sendLine(page: Page, text: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await page.keyboard.press('Enter');
}
