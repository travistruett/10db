import { join } from 'node:path';
import { expect } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { daemonUrl } from './daemon-url';
import { E2E_DIR } from './paths';
import { test } from './routed-test';
import { auth, createRepository } from './shape-project';

// A lane on a ChatGPT plan account: the account is added and confirmed over the API, a project is set to
// it, and one task runs to Done. The fake adapter serves every provider. A run's own views name no account,
// so the run is tied to it through the account's usage, which lists the project the run billed it for.

const Id = z.looseObject({ id: z.string() });
const Added = z.looseObject({ account: Id });
const Started = z.looseObject({ model: z.string() });

const PROJECT = 'codex-lane';
const ACCOUNT = 'Work ChatGPT';
const TITLE = 'Note the Codex run';
// A lane's step, pushed to the page by the daemon's events.
const STEP_MS = 60_000;

test('a task on a ChatGPT plan account runs to Done and is billed to that account', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const added = await request.post(`${daemonUrl}/accounts`, {
    headers: auth,
    data: { kind: 'codex_signin', label: ACCOUNT },
  });
  expect(added.ok(), await added.text()).toBe(true);
  const accountId = Added.parse(await added.json()).account.id;
  // The identity a sign-in's Confirm records: a login account starts no session without one.
  const confirmed = await request.patch(`${daemonUrl}/accounts/${accountId}`, {
    headers: auth,
    data: { expectedIdentity: 'builder@example.com' },
  });
  expect(confirmed.ok(), await confirmed.text()).toBe(true);

  const repo = join(E2E_DIR, 'codex-lane-repo');
  createRepository(repo, {});
  const created = await request.post(`${daemonUrl}/projects`, {
    headers: auth,
    data: {
      name: PROJECT,
      repoPath: repo,
      gateCommand: 'true',
      areas: [{ name: 'repo', globs: ['**'] }],
      handoffPct: 40,
      nudgePct: 50,
      delivery: 'local',
      // A light task runs no review, so it works in the repository itself.
      workspaceMode: 'shared',
      defaultRigor: 'light',
      accountId,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const projectId = Id.parse(await created.json()).id;
  const task = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: TITLE, acceptanceCriteria: ['the file is written'], areas: ['repo'] },
  });
  expect(task.ok(), await task.text()).toBe(true);
  const started = await request.post(`${daemonUrl}/tasks/${Id.parse(await task.json()).id}/start`, {
    headers: auth,
  });
  expect(started.ok(), await started.text()).toBe(true);
  // The run resolved one of Codex's models, not the Claude model the default account would give it.
  expect(Started.parse(await started.json()).model).toMatch(/^gpt-/);

  await claudeIsInstalled(page);
  await page.addInitScript((id: string) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');

  const card = page
    .getByRole('list', { name: 'Done tasks' })
    .getByRole('listitem', { name: TITLE, exact: true });
  await expect(card).toBeVisible({ timeout: STEP_MS });

  await page.goto('/settings/harness');
  await expect(page.getByRole('combobox', { name: 'Harness', exact: true })).toHaveValue('Codex');
  await expect(page.getByRole('combobox', { name: 'Account', exact: true })).toHaveValue(ACCOUNT);

  // What the Codex path lacks, where the product says so.
  await page.getByRole('link', { name: 'MCP Servers', exact: true }).click();
  await expect(
    page.getByText('None on Codex: claude.ai connectors belong to a Claude plan'),
  ).toBeVisible();

  await page.goto('/settings/accounts');
  await page.getByRole('button', { name: `Open ${ACCOUNT}` }).click();
  const account = page.getByRole('dialog', { name: new RegExp(ACCOUNT) });
  await expect(account.getByText(`Used by: ${PROJECT}'s agents`)).toBeVisible();
  // The usage is the run's: the project has no other session.
  await expect(
    account.getByRole('table', { name: 'Usage by project' }).getByRole('row', {
      name: new RegExp(PROJECT),
    }),
  ).toBeVisible();
});
