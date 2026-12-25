import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANSWERER_HEADER, Answerer, LanePermissionsDto } from '@10db/contracts';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { tempDir } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { apiClient } from './api-client';

let data: { path: string; cleanup(): void };
let daemon: RunningDaemon;
beforeEach(async () => {
  data = tempDir('lane permissions');
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'debug',
    caffeinate: () => null,
    watch: false,
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  await daemon.stop();
  data.cleanup();
});

async function call(method: 'GET' | 'PUT', body?: unknown): Promise<unknown> {
  const builder = { [ANSWERER_HEADER]: Answerer.Builder };
  const api = apiClient(daemon.url, daemon.token);
  const res = await api.send(method, '/settings/lane-permissions', body, builder);
  return LanePermissionsDto.parse(res.body);
}

describe('the lane permission setting', () => {
  it('starts on, and keeps what the builder sets', async () => {
    expect(await call('GET')).toEqual({ autoMode: true });
    expect(await call('PUT', { autoMode: false })).toEqual({ autoMode: false });
    expect(await call('GET')).toEqual({ autoMode: false });
    expect(await call('PUT', { autoMode: true })).toEqual({ autoMode: true });
    expect(await call('GET')).toEqual({ autoMode: true });
  });
});
