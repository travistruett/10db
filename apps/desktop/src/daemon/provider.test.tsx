import { PROTOCOL_VERSION } from '@10db/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse, ws } from 'msw';
import { describe, expect, it, onTestFinished } from 'vitest';
import { baseHandlers, daemonUrl, renderWithDaemon, server, TEST_CONNECTION } from '../test/daemon';
import { daemonEvent } from '../test/fixtures';
import type { ShellStartupReader } from '../startup/startup-steps';
import type { ConnectionResolver, DaemonConnection } from './connection';
import { useEventStream } from './events';
import { HEALTH_TIMEOUT_MS, useDaemon, useDaemonStatus } from './provider';

const FAST = { healthy: 40, disconnected: 40 } as const;

function StatusProbe() {
  const status = useDaemonStatus();
  const { connection } = useDaemon();
  return (
    <p data-testid="probe">
      {status.kind} {connection.url}
    </p>
  );
}

const probeText = (): string | null => screen.getByTestId('probe').textContent;

describe('DaemonProvider', () => {
  it('waits on a connecting screen and says why', async () => {
    const failing: ConnectionResolver = () =>
      Promise.reject(new Error('Set VITE_DAEMON_TOKEN to the daemon UI token'));
    renderWithDaemon(<StatusProbe />, { resolve: failing });
    expect(await screen.findByText('Starting 10db…')).toBeTruthy();
    // The screen says what happens next; the reason is in the steps.
    fireEvent.click(screen.getByRole('button', { name: 'Show Steps' }));
    expect(await screen.findByText(/Set VITE_DAEMON_TOKEN/)).toBeTruthy();
    expect(screen.queryByTestId('probe')).toBeNull();
    // The steps choice is kept; close them so the next test starts closed.
    fireEvent.click(screen.getByRole('button', { name: 'Hide Steps' }));
  });

  it('shows the steps behind a control, in the order they happened, and remembers the choice', async () => {
    const failing: ConnectionResolver = () => Promise.reject(new Error('no daemon yet'));
    const readShell: ShellStartupReader = () =>
      Promise.resolve({
        daemonStartedAt: Date.now(),
        steps: [{ label: 'Updating the database', at: Date.now() }],
        exit: null,
        updatingTo: null,
      });
    const first = renderWithDaemon(<StatusProbe />, { resolve: failing, readShell });
    expect(await screen.findByText('Updating the database…')).toBeTruthy();
    expect(screen.queryByText('Window loaded')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Steps' }));
    expect(await screen.findByText('Window loaded')).toBeTruthy();
    expect(screen.getByText('Daemon started')).toBeTruthy();
    expect(await screen.findByText(/Asked the daemon, try 1/)).toBeTruthy();
    // A new window opens on the list again.
    cleanup();
    first.queryClient.clear();
    renderWithDaemon(<StatusProbe />, { resolve: failing, readShell });
    expect(await screen.findByText('Window loaded')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Steps' }));
    expect(screen.queryByText('Window loaded')).toBeNull();
  });

  it.each([
    [
      'the daemon exited',
      { exit: { reason: 'It exited with code 1.', detail: 'boom' }, updatingTo: null },
      ['10db couldn’t start.', 'It exited with code 1.', 'boom'],
    ],
    [
      'the app was relaunched to install an update',
      { exit: null, updatingTo: 'abcdef0123456789' },
      ['Installing the update…'],
    ],
  ])('says so when %s', async (_name, signal, words) => {
    const failing: ConnectionResolver = () => Promise.reject(new Error('no daemon yet'));
    const readShell: ShellStartupReader = () =>
      Promise.resolve({ daemonStartedAt: null, steps: [], ...signal });
    renderWithDaemon(<StatusProbe />, { resolve: failing, readShell });
    for (const word of words) expect(await screen.findByText(word)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try Again' }) !== null).toBe(signal.exit !== null);
    expect(screen.queryByRole('button', { name: 'Open Log' }) !== null).toBe(signal.exit !== null);
  });

  it('renders the app once the daemon answers', async () => {
    server.use(...baseHandlers());
    renderWithDaemon(<StatusProbe />);
    await waitFor(() => {
      expect(probeText()).toBe(`connected ${TEST_CONNECTION.url}`);
    });
  });

  it('stops at a version mismatch instead of rendering the app', async () => {
    server.use(
      http.get(daemonUrl('/health'), () =>
        HttpResponse.json({
          status: 'ok',
          protocolVersion: PROTOCOL_VERSION + 1,
          startedAt: '2026-10-13T12:00:00.000Z',
        }),
      ),
      ...baseHandlers(),
    );
    renderWithDaemon(<StatusProbe />);
    expect(await screen.findByText('10db needs a restart')).toBeTruthy();
    expect(screen.queryByTestId('probe')).toBeNull();
  });

  it('follows a restarted daemon to its new port and resumes the stream after the last event', async () => {
    const portB: DaemonConnection = { url: 'http://127.0.0.1:5000', token: 'test-token-2' };
    let announced: DaemonConnection = TEST_CONNECTION;
    const resolve: ConnectionResolver = () => Promise.resolve(announced);
    const streamA = ws.link('ws://127.0.0.1:4999/events/stream');
    const streamB = ws.link('ws://127.0.0.1:5000/events/stream');
    const seen: number[] = [];
    const urlsB: string[] = [];
    let headCallsB = 0;
    let firstA = true;

    function StreamProbe() {
      useEventStream((event) => {
        seen.push(event.seq);
      });
      return <StatusProbe />;
    }

    server.use(
      ...baseHandlers({ headSeq: 10 }),
      streamA.addEventListener('connection', ({ client }) => {
        if (!firstA) return;
        firstA = false;
        client.send(JSON.stringify(daemonEvent({ seq: 11 })));
        client.send(JSON.stringify(daemonEvent({ seq: 12 })));
      }),
    );
    renderWithDaemon(<StreamProbe />, { resolve, intervals: FAST });
    await waitFor(() => {
      expect(seen).toEqual([11, 12]);
    });

    // The daemon is killed: port 4999 stops answering, and the supervisor restarts it on 5000,
    // which isn't ready yet.
    announced = portB;
    server.use(
      http.get(daemonUrl('/health'), () => HttpResponse.error()),
      http.get(daemonUrl('/health', portB.url), () => HttpResponse.error()),
    );
    for (const client of streamA.clients) client.close();
    await waitFor(() => {
      expect(probeText()).toMatch(/^reconnecting /);
    });

    // The new daemon comes up; its event log continues from the same database.
    server.use(
      http.get(daemonUrl('/health', portB.url), () =>
        HttpResponse.json({
          status: 'ok',
          protocolVersion: PROTOCOL_VERSION,
          startedAt: '2026-10-14T08:00:00.000Z',
        }),
      ),
      http.post(daemonUrl('/events/ticket', portB.url), () =>
        HttpResponse.json({ ticket: 'ticket-b', expiresAt: '2026-10-14T08:00:30.000Z' }),
      ),
      http.get(daemonUrl('/events/head', portB.url), () => {
        headCallsB += 1;
        return HttpResponse.json({ seq: 99 });
      }),
      streamB.addEventListener('connection', ({ client }) => {
        urlsB.push(client.url.toString());
        client.send(JSON.stringify(daemonEvent({ seq: 12 })));
        client.send(JSON.stringify(daemonEvent({ seq: 13 })));
      }),
    );
    await waitFor(() => {
      expect(probeText()).toBe(`connected ${portB.url}`);
    });
    await waitFor(() => {
      expect(seen).toEqual([11, 12, 13]);
    });
    const resumed = new URL(urlsB[0] ?? 'ws://missing');
    expect(resumed.searchParams.get('after')).toBe('12');
    expect(resumed.searchParams.get('ticket')).toBe('ticket-b');
    // It resumed from its own cursor; it didn't skip to the new daemon's head.
    expect(headCallsB).toBe(0);
  });

  it('keeps looking for a restarted daemon when one lookup of its address never answers, and sends its new token', async () => {
    const restarted: DaemonConnection = { url: 'http://127.0.0.1:5000', token: 'test-token-2' };
    let announced: DaemonConnection = TEST_CONNECTION;
    let hangNext = false;
    const resolve: ConnectionResolver = () => {
      if (!hangNext) return Promise.resolve(announced);
      hangNext = false;
      return new Promise<never>(() => undefined);
    };
    const bearers: (string | null)[] = [];

    server.use(...baseHandlers());
    renderWithDaemon(<StatusProbe />, {
      resolve,
      intervals: { ...FAST, attemptDeadline: 200 },
    });
    await waitFor(() => {
      expect(probeText()).toBe(`connected ${TEST_CONNECTION.url}`);
    });

    // The daemon goes down, and the first lookup of where it went never comes back.
    hangNext = true;
    server.use(http.get(daemonUrl('/health'), () => HttpResponse.error()));
    await waitFor(() => {
      expect(probeText()).toMatch(/^reconnecting /);
    });

    // It comes back on another port with another token; the window reads both again.
    announced = restarted;
    server.use(
      http.get(daemonUrl('/health', restarted.url), ({ request }) => {
        bearers.push(request.headers.get('authorization'));
        return HttpResponse.json({
          status: 'ok',
          protocolVersion: PROTOCOL_VERSION,
          startedAt: '2026-11-25T23:58:00.000Z',
        });
      }),
      ...baseHandlers({ url: restarted.url }),
    );
    await waitFor(() => {
      expect(probeText()).toBe(`connected ${restarted.url}`);
    });
    expect(bearers.at(-1)).toBe(`Bearer ${restarted.token}`);
  });

  it('checks again the moment the page comes back, instead of waiting on a timer the browser held', async () => {
    const shown = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    onTestFinished(() => {
      if (shown === undefined) Reflect.deleteProperty(document, 'visibilityState');
      else Object.defineProperty(document, 'visibilityState', shown);
    });
    server.use(...baseHandlers());
    // Polls far apart, so only the wake can explain an answer within the test.
    renderWithDaemon(<StatusProbe />, { intervals: { healthy: 600_000, disconnected: 600_000 } });
    await waitFor(() => {
      expect(probeText()).toBe(`connected ${TEST_CONNECTION.url}`);
    });
    server.use(http.get(daemonUrl('/health'), () => HttpResponse.error()));
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => {
      expect(probeText()).toMatch(/^reconnecting /);
    });
    server.resetHandlers();
    server.use(...baseHandlers());
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(probeText()).toBe(`connected ${TEST_CONNECTION.url}`);
    });
  });

  it('treats a daemon that stops answering as down instead of waiting on it', async () => {
    server.use(...baseHandlers());
    renderWithDaemon(<StatusProbe />, { intervals: FAST });
    await waitFor(() => {
      expect(probeText()).toBe(`connected ${TEST_CONNECTION.url}`);
    });
    // The process is alive and accepting connections but never answers.
    server.use(http.get(daemonUrl('/health'), () => new Promise<never>(() => undefined)));
    await waitFor(
      () => {
        expect(probeText()).toMatch(/^reconnecting /);
      },
      { timeout: HEALTH_TIMEOUT_MS + 15_000 },
    );
  });
});
