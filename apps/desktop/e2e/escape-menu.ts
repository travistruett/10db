import { expect, type Page } from '@playwright/test';

/**
 * Closes the open menu with Escape, once the key can reach it. A menu takes focus on a timer after it opens
 * and closes on Escape only from inside; WebKit on Linux leaves focus on the clicked trigger until then, where
 * the key does nothing, and the next click on the trigger would close the menu instead of opening it.
 */
export async function escapeMenu(page: Page): Promise<void> {
  const menu = page.getByRole('menu');
  await expect
    .poll(() => menu.evaluate((el) => el.contains(document.activeElement)), {
      message: 'the menu holds focus',
    })
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
}
