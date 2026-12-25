import { DaemonEvent } from '@10db/contracts';
import { afterEach, beforeEach } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon, startDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir } from './fixtures';
import { taskListOf } from './task-list';

/**
 * A fresh daemon over a fresh data directory and repository for each test, stopped and removed after it.
 * `options` is read before each start and lays over the defaults, whose tick is long enough that nothing
 * starts, or moves on, while a test looks.
 */
export function useApiDaemon(
  label: string,
  options: () => Partial<Parameters<typeof startDaemon>[0]> = () => ({}),
) {
  let data: { path: string; cleanup(): void };
  let repo: { path: string; cleanup(): void };
  let daemon: RunningDaemon;
  beforeEach(async () => {
    data = tempDir(label);
    repo = createTempRepo();
    daemon = await startDaemonWithProfiles({
      sandbox: null,
      dataDir: data.path,
      port: 0,
      adapter: new FakeAdapter({}),
      logLevel: 'debug',
      caffeinate: () => null,
      watch: false,
      tickMs: 3_600_000,
      ...options(),
    });
  });
  afterEach(async () => {
    await daemon.stop();
    repo.cleanup();
    data.cleanup();
  });

  const api = () => apiClient(daemon.url, daemon.token);
  return {
    get data() {
      return data;
    },
    get repo() {
      return repo;
    },
    get daemon() {
      return daemon;
    },
    api,
    send: (path: string, body: unknown = {}) => api().send('POST', path, body),
    tasksOf: (projectId: string) =>
      api().get(`/projects/${projectId}/tasks`, taskListOf(projectId)),
    eventsAfter: (seq: number) => api().get(`/events?after=${String(seq)}`, z.array(DaemonEvent)),
  };
}
