import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { requestMeter, type RequestMeter } from './request-meter';

/** A meter on a fake clock that records the name of each unit that ran over 100 ms. */
function appWithClock(): { app: Hono; slow: string[] } {
  let now = 0;
  const slow: string[] = [];
  const meter: RequestMeter = {
    measure: (unit, run) => {
      const startedAt = now;
      try {
        return run();
      } finally {
        if (now - startedAt > 100) slow.push(unit());
      }
    },
  };
  const app = new Hono();
  app.use('*', requestMeter(meter));
  app.get('/tasks/:id', (c) => {
    now += Number(c.req.query('ms'));
    return c.json({ id: c.req.param('id') });
  });
  // A long poll: a quick start, then a wait that the daemon spends doing nothing.
  app.get('/poll', async (c) => {
    await Promise.resolve();
    now += 25_000;
    return c.json({});
  });
  return { app, slow };
}

describe('requestMeter', () => {
  it('names a slow request by its method, route pattern, query names and caller', async () => {
    const { app, slow } = appWithClock();
    await app.request('/tasks/t-1?ms=400', { headers: { origin: 'tauri://localhost' } });
    await app.request('/tasks/t-2?ms=400', { headers: { 'x-10db-skill-version': '3' } });
    await app.request('/tasks/t-3?ms=10');
    expect(slow).toEqual([
      'GET /tasks/:id?ms from tauri://localhost',
      'GET /tasks/:id?ms from agent-skill',
    ]);
  });

  it('does not count what a request waits for after its handler yields', async () => {
    const { app, slow } = appWithClock();
    await app.request('/poll');
    expect(slow).toEqual([]);
  });
});
