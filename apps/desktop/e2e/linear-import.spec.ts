import { expect } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { fakeLinearKey, sampleIssues } from './linear-import-fake';
import { test } from './routed-test';
import { selectProject } from './select-project';
import { auth, createProject } from './shape-project';

// Import From Linear on the Board: the daemon is real; the project's Linear key and the three Linear-backed
// routes are answered by `fakeLinearKey`, since the e2e daemon has no Linear to read. The daemon's side of an
// import (one task per issue, parked, undone) is covered by its own integration tests.
test('imports ticked issues from the Board, asking for a missing "done when"', async ({
  page,
  request,
}) => {
  const projectId = await createProject(request, 'linear-import');
  await selectProject(page, projectId);
  const made = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: 'Already here', acceptanceCriteria: ['It is there'], areas: ['repo'] },
  });
  const taskId = z.looseObject({ id: z.string() }).parse(await made.json()).id;
  let release: () => void = () => undefined;
  const importGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fake = await fakeLinearKey(page, projectId, sampleIssues(taskId), { importGate });

  await page.goto('/board');
  await page.getByRole('button', { name: 'More board actions' }).click();
  await page.getByRole('menuitem', { name: /Import From Linear/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Select SMP-12' })).toBeVisible();

  // A row already on the Board cannot be ticked.
  await expect(page.getByRole('checkbox', { name: 'Select SMP-9' })).toBeDisabled();

  await page.getByRole('checkbox', { name: 'Select SMP-12' }).check();
  await page.getByRole('checkbox', { name: 'Select SMP-14' }).check();
  await expect(page.getByTestId('linear-selected-count')).toHaveText('2 selected');

  // A selection survives a filter change, and the count says what the filter hides.
  await page.getByLabel('Search issues').pressSequentially('SMP-13');
  await expect(page.getByTestId('linear-selected-count')).toHaveText(
    '2 selected, 2 hidden by filters',
  );
  await page.getByLabel('Search issues').fill('');

  // SMP-14 says nothing about when it is done: the form asks, and Enter on the last field imports.
  await page.getByRole('button', { name: 'Import 2 Tasks' }).click();
  const line = page.getByLabel('Done when, SMP-14');
  await expect(line).toBeFocused();
  await line.pressSequentially('The colors are chosen');
  // Enter twice while the import runs: it still imports once.
  await line.press('Enter');
  await expect.poll(() => fake.imports.length).toBe(1);
  await line.press('Enter');
  release();
  await expect(page.getByTestId('linear-import-done')).toContainText('2 tasks added to Icebox');
  await expect(page.getByText('Nothing starts until you move one to Ready.')).toBeVisible();
  expect(fake.imports).toHaveLength(1);
  expect(fake.imports).toEqual([
    {
      park: true,
      issues: [{ id: 'a1' }, { id: 'a3', criteria: ['The colors are chosen'] }],
    },
  ]);
  await page.getByRole('button', { name: 'Show on the Board' }).click();

  // The row already on the Board opens its task.
  await page.getByRole('button', { name: 'More board actions' }).click();
  await page.getByRole('menuitem', { name: /Import From Linear/ }).click();
  await page.getByRole('button', { name: 'Open the task for SMP-9' }).click();
  await expect(page).toHaveURL(/task=/);
});
