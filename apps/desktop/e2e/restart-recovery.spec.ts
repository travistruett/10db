import { join } from 'node:path';
import { expect } from '@playwright/test';
import { z } from 'zod';
import { claudeIsInstalled } from './claude-is-installed';
import { daemonUrl } from './daemon-url';
import { E2E_DIR } from './paths';
import { test } from './routed-test';
import { auth, createRepository } from './shape-project';

// Core flow 13: a daemon that is killed mid-run and started again. The app shows it lost the daemon and
// reconnects, and the run that was past STARTING (the spec waits for RUNNING before the kill) is recovered as `apps/daemon/src/recovery` and
// `decisions/2026-11-26-a-freeze-kill-is-not-a-crash-of-every-run.md` specify: it resumes in a new session and lands in Done.

const Id = z.looseObject({ id: z.string() });
const Runs = z.array(
  z.looseObject({
    taskTitle: z.string(),
    state: z.string(),
    lastActivityAt: z.unknown(),
  }),
);

const TITLE = 'Recover the notes';
// A lane's step, or the daemon's recovery of it, pushed to the page by the daemon's events.
const STEP_MS = 60_000;
// The pill shows after 5 s without the daemon (`shell/reconnecting-indicator.tsx`).
const LOST_MS = 30_000;

test('a daemon killed mid-run is started again, the app reconnects and the run is recovered to Done', async ({
  page,
  request,
  fileDaemon,
}) => {
  test.setTimeout(120_000);
  const repo = join(E2E_DIR, 'restart-recovery-repo');
  createRepository(repo, {});
  const created = await request.post(`${daemonUrl}/projects`, {
    headers: auth,
    data: {
      name: 'restart-recovery',
      repoPath: repo,
      gateCommand: 'true',
      areas: [{ name: 'repo', globs: ['**'] }],
      handoffPct: 40,
      nudgePct: 50,
      delivery: 'local',
      workspaceMode: 'worktree',
      defaultRigor: 'light',
    },
  });
  expect(created.ok()).toBe(true);
  const projectId = Id.parse(await created.json()).id;
  const task = await request.post(`${daemonUrl}/projects/${projectId}/tasks`, {
    headers: auth,
    data: { title: TITLE, acceptanceCriteria: ['the file is written'], areas: ['repo'] },
  });
  expect(task.ok()).toBe(true);
  const started = await request.post(`${daemonUrl}/tasks/${Id.parse(await task.json()).id}/start`, {
    headers: auth,
  });
  expect(started.ok()).toBe(true);

  await claudeIsInstalled(page);
  await page.addInitScript((id: string) => {
    window.localStorage.setItem('tendb.project', JSON.stringify(id));
  }, projectId);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/board');

  // The first session writes its file and holds, so the run is in progress when the daemon is killed.
  const card = (list: string) =>
    page.getByRole('list', { name: list }).getByRole('listitem', { name: TITLE, exact: true });
  await expect(card('In progress tasks')).toBeVisible({ timeout: STEP_MS });

  // "In progress" holds a queued or starting run too, and a restart costs those nothing (or, queued, skips the
  // hold). The kill waits for the daemon to say the session is RUNNING and has recorded its Write, the activity
  // that stamps `lastActivityAt`, so the run is past STARTING and held at the script's `hang`.
  const findRun = async () => {
    const response = await request.get(`${daemonUrl}/workstreams`, {
      headers: auth,
    });
    return Runs.parse(await response.json()).find((run) => run.taskTitle === TITLE);
  };
  await expect
    .poll(
      async () => {
        const run = await findRun();
        return run?.state === 'RUNNING' && run.lastActivityAt !== null;
      },
      { timeout: STEP_MS },
    )
    .toBe(true);

  await fileDaemon.kill();
  await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toBeVisible({
    timeout: LOST_MS,
  });

  await fileDaemon.restart();
  await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toHaveCount(0, {
    timeout: STEP_MS,
  });

  // Recovery requeues the run with its session to resume; the second session commits and the review lands it.
  await expect(card('Done tasks')).toBeVisible({ timeout: STEP_MS });
  await expect(card('Blocked tasks')).toHaveCount(0);
});
