import { expect, type Page } from '@playwright/test';

/** The width at which the frame draws its wide band (shell-layout.ts WIDE_FROM_PX). */
const WIDE_FROM_PX = 1000;

/**
 * Resizes the viewport and waits until the frame has drawn that width's band. The frame picks its band from a
 * `resize` listener, which a busy page delivers late; an axe scan taken before it sees the old band's layout
 * squeezed into the new width. The Toggle sidebar button shows the band: `aria-pressed` when wide,
 * `aria-expanded` otherwise.
 */
export async function resizePage(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  const toggle = page.locator('[aria-label="Toggle sidebar"]');
  if (width >= WIDE_FROM_PX) {
    await expect(toggle).toHaveAttribute('aria-pressed', /^(true|false)$/);
  } else {
    await expect(toggle).toHaveAttribute('aria-expanded', /^(true|false)$/);
  }
}
