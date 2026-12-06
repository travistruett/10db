import { expect, type Page } from '@playwright/test';
import { z } from 'zod';
import { expectAccessible } from './expect-accessible';
import { resizePage } from './resize-page';

// Steps the sessions specs share: the fixtures they commit, the axe scans over what is drawn, and a session's row.

export const FILES: Readonly<Record<string, string>> = {
  'src/login.ts': 'export const login = () => null;\n',
  'docs/a b.md': '# Notes\n',
};

export const Tasks = z.array(z.looseObject({ id: z.string(), title: z.string() }));
export const Workstreams = z.array(z.looseObject({ id: z.string(), projectId: z.string() }));

async function setScheme(page: Page, scheme: 'dark' | 'light'): Promise<void> {
  const html = page.locator('html');
  if ((await html.getAttribute('data-mantine-color-scheme')) === scheme) return;
  // The theme is set in Settings › Appearance; here it is written where Mantine keeps it, and the storage
  // event Mantine listens for applies it without leaving the page under test.
  await page.evaluate((value) => {
    const key = 'mantine-color-scheme-value';
    window.localStorage.setItem(key, value);
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue: value, storageArea: window.localStorage }),
    );
  }, scheme);
  await expect(html).toHaveAttribute('data-mantine-color-scheme', scheme);
}

/** axe over what is drawn, dark then light, at each width. */
export async function scan(
  page: Page,
  widths: readonly number[],
  what: string,
  exclude: readonly string[] = [],
): Promise<void> {
  for (const width of widths) {
    await resizePage(page, width, 900);
    for (const scheme of ['dark', 'light'] as const) {
      await setScheme(page, scheme);
      await expectAccessible(page, `${what}, ${String(width)} ${scheme}`, exclude);
    }
  }
  await setScheme(page, 'dark');
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** axe over an open modal, light then dark, set on the page's own attribute so the modal stays open. */
export async function scanModal(page: Page, what: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.evaluate((value) => {
      document.documentElement.setAttribute('data-mantine-color-scheme', value);
    }, scheme);
    await expectAccessible(page, `${what}, ${scheme}`);
  }
}

/** The polite region's messages, as the page recorded them from its first paint. */
export function record(): void {
  const announced: string[] = [];
  Object.assign(window, { announced });
  new MutationObserver(() => {
    const said = document.querySelector('[aria-label="Sessions announcements"]')?.textContent ?? '';
    if (said !== '' && announced.at(-1) !== said) announced.push(said);
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

export const sessionRow = (page: Page, title: RegExp) => page.getByRole('option', { name: title });
