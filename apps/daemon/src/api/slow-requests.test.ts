import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { slowRequestLog, type SlowRequest } from './slow-requests';

/** An app whose handlers advance a fake clock by the time the route is said to take. */
function appWithClock(): { app: Hono; reports: SlowRequest[] } {
  let now = 0;
  const reports: SlowRequest[] = [];
  const app = new Hono();
  app.use(
    '*',
    slowRequestLog({
      now: () => now,
      report: (request) => reports.push(request),
    }),
  );
  app.get('/tasks/:id', (c) => {
    now += Number(c.req.query('ms'));
    return c.json({ id: c.req.param('id') }, 202);
  });
  return { app, reports };
}

describe('slowRequestLog', () => {
  it('reports a request over 250 ms by its route pattern, with method, status, time and size', async () => {
    const { app, reports } = appWithClock();
    await app.request('/tasks/t-1?ms=400');
    // A JSON body declares no length, and the log never reads a body to count it.
    expect(reports).toEqual([
      { route: '/tasks/:id', method: 'GET', status: 202, ms: 400, bytes: null },
    ]);
  });

  it('writes nothing for a request at or under 250 ms', async () => {
    const { app, reports } = appWithClock();
    await app.request('/tasks/t-1?ms=250');
    await app.request('/tasks/t-2?ms=10');
    expect(reports).toEqual([]);
  });
});
