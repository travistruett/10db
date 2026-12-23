import { expect, type Locator } from '@playwright/test';

/** Opens one line of a task's Brief, by the words it starts with, and leaves an open one open. */
export async function openBriefRow(drawer: Locator, label: string): Promise<void> {
  // A row's own content may hold a button of the same name (the Evals watchpoint), so it is found by its mark.
  const row = drawer.locator('[data-opens]').filter({ hasText: new RegExp(`^${label}`) });
  await expect(row).toBeVisible();
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}

/** Opens the drawer's form, from its menu. */
export async function editTask(drawer: Locator): Promise<void> {
  await drawer.getByRole('button', { name: 'Task menu' }).click();
  await drawer.page().getByRole('menuitem', { name: 'Edit Task' }).click();
}
