import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { claudeIsInstalled } from './claude-is-installed';
import { createProject } from './shape-project';
import { selectProject } from './select-project';

/** A project of its own holding `files`, the Board open on it at 1280 by 900. */
export async function openProject(
  page: Page,
  request: APIRequestContext,
  name: string,
  files: Record<string, string>,
): Promise<string> {
  const projectId = await createProject(request, name, [{ name: 'repo', globs: ['**'] }], files);
  await claudeIsInstalled(page);
  await selectProject(page, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');
  await expect(page.getByRole('button', { name: new RegExp(`^Project: ${name}`) })).toBeVisible();
  return projectId;
}

/** Sends the first line of a fresh session, which the book scripts. */
export async function startSession(page: Page, line: string): Promise<void> {
  await page.keyboard.press('Meta+t');
  await expect(page).toHaveURL(/\/sessions\?fresh=/);
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.click();
  await composer.pressSequentially(line);
  await composer.press('Enter');
}
