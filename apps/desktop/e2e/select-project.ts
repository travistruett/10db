import type { Page } from '@playwright/test';

/**
 * Makes the app open on this project. The Board and the other project views show the remembered
 * project, else the first by name, and specs sharing a worker's data directory add projects of their
 * own that can sort first. Call it before the first `page.goto`.
 */
export async function selectProject(page: Page, projectId: string): Promise<void> {
  await page.addInitScript((id: string) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
}
