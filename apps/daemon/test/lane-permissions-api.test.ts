import { describe, expect, it } from 'vitest';
import { ANSWERER_HEADER, Answerer, LanePermissionsDto } from '@10db/contracts';
import { apiClient } from './api-client';
import { useApiDaemon } from './api-daemon';

const app = useApiDaemon('lane permissions');

async function call(method: 'GET' | 'PUT', body?: unknown): Promise<unknown> {
  const builder = { [ANSWERER_HEADER]: Answerer.Builder };
  const api = apiClient(app.daemon.url, app.daemon.token);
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
