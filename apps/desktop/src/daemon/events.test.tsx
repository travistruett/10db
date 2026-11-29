import { EventsHead, type DaemonEvent } from '@10db/contracts';
import { screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { describe, expect, it } from 'vitest';
import { baseHandlers, daemonUrl, eventStream, renderWithDaemon, server } from '../test/daemon';
import { daemonEvent, workstreamDto } from '../test/fixtures';
import {
  EVENT_INVALIDATIONS,
  eventStreamUrl,
  INVALIDATIONS,
  invalidationsFor,
  useEventStream,
} from './events';
import { useProjects, useWorkstreams } from './queries';
import { runsOf } from './run-live';

function Stream({ onEvent }: { readonly onEvent?: (event: DaemonEvent) => void }) {
  useEventStream(onEvent);
  return null;
}

function ProjectCount() {
  const projects = useProjects();
  return <p data-testid="count">{projects.data?.length ?? '-'}</p>;
}

function RunState() {
  const runs = useWorkstreams({ active: false });
  return <p>{runs.data?.map((run) => run.state).join(',') ?? '-'}</p>;
}

/**
 * Counts fetches of the project list and holds `/events/head` until the first one is served. Without
 * the hold, whether the list fetch or the stream's open-time refetch comes first depends on timing.
 */
function listBeforeHead(): {
  readonly handlers: HttpHandler[];
  readonly fetches: () => number;
} {
  let fetches = 0;
  let release: () => void = () => undefined;
  const listed = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    fetches: () => fetches,
    handlers: [
      http.get(daemonUrl('/projects'), () => {
        fetches += 1;
        release();
        return HttpResponse.json([]);
      }),
      http.get(daemonUrl('/events/head'), async () => {
        await listed;
        return HttpResponse.json(EventsHead.parse({ seq: 0 }));
      }),
    ],
  };
}

describe('useEventStream', () => {
  it('starts at the head instead of replaying history', async () => {
    const urls: string[] = [];
    server.use(
      ...baseHandlers({ headSeq: 41 }),
      eventStream.addEventListener('connection', ({ client }) => {
        urls.push(client.url.toString());
      }),
    );
    renderWithDaemon(<Stream />);
    await waitFor(() => {
      expect(urls).toHaveLength(1);
    });
    const url = new URL(urls[0] ?? 'ws://missing');
    expect(url.searchParams.get('after')).toBe('41');
    expect(url.searchParams.get('ticket')).toBe('test-ticket');
    expect(url.searchParams.get('token')).toBeNull();
  });

  it('refetches once when the stream first opens, so nothing between the list fetch and the head is missed', async () => {
    const list = listBeforeHead();
    server.use(...list.handlers, ...baseHandlers());
    renderWithDaemon(
      <>
        <Stream />
        <ProjectCount />
      </>,
    );
    expect(await screen.findByText('0')).toBeTruthy();
    await waitFor(() => {
      expect(list.fetches()).toBe(2);
    });
  });

  it('ignores frames that are not events', async () => {
    const seen: number[] = [];
    server.use(
      ...baseHandlers(),
      eventStream.addEventListener('connection', ({ client }) => {
        client.send('not json');
        client.send(JSON.stringify({ seq: 'x' }));
        client.send(JSON.stringify(daemonEvent({ seq: 5 })));
      }),
    );
    renderWithDaemon(
      <Stream
        onEvent={(event) => {
          seen.push(event.seq);
        }}
      />,
    );
    await waitFor(() => {
      expect(seen).toEqual([5]);
    });
  });

  it('reconnects after a drop and resumes after the last event without duplicates', async () => {
    const urls: string[] = [];
    const seen: number[] = [];
    server.use(
      ...baseHandlers({ headSeq: 41 }),
      eventStream.addEventListener('connection', ({ client }) => {
        urls.push(client.url.toString());
        // Every connection replays 42, so the second one tests that the client drops the duplicate.
        client.send(JSON.stringify(daemonEvent({ seq: 42 })));
        if (urls.length > 1) client.send(JSON.stringify(daemonEvent({ seq: 43 })));
      }),
    );
    renderWithDaemon(
      <Stream
        onEvent={(event) => {
          seen.push(event.seq);
        }}
      />,
    );
    // MSW 3 delivers nothing when close() runs synchronously in the connection listener, so the
    // test drops the socket once the first event has been seen.
    await waitFor(() => {
      expect(seen).toEqual([42]);
    });
    for (const client of eventStream.clients) client.close();
    await waitFor(
      () => {
        expect(seen).toEqual([42, 43]);
      },
      { timeout: 15_000 },
    );
    expect(new URL(urls[1] ?? 'ws://missing').searchParams.get('after')).toBe('42');
  });

  it('patches a changed run into the run list and reads no run list again', async () => {
    const run = workstreamDto({ state: 'RUNNING' });
    let listReads = 0;
    const sockets: { send: (data: string) => void }[] = [];
    server.use(
      eventStream.addEventListener('connection', ({ client }) => {
        sockets.push(client);
      }),
      http.get(daemonUrl('/workstreams'), () => {
        listReads += 1;
        return HttpResponse.json([run]);
      }),
      http.get(daemonUrl('/workstreams/:id'), () =>
        HttpResponse.json({ ...run, state: 'WAITING_HUMAN' }),
      ),
      ...baseHandlers(),
    );
    renderWithDaemon(
      <>
        <Stream />
        <RunState />
      </>,
    );
    await screen.findByText('RUNNING');
    // The stream's first open reads what is on screen once more; the event comes after it.
    await waitFor(() => {
      expect(sockets).toHaveLength(1);
      expect(listReads).toBe(2);
    });
    sockets[0]?.send(
      JSON.stringify(
        daemonEvent({
          seq: 9,
          type: 'workstream.changed',
          entityType: 'workstream',
          entityId: run.id,
          data: { from: 'RUNNING', to: 'WAITING_HUMAN', reason: null },
        }),
      ),
    );
    await screen.findByText('WAITING_HUMAN');
    expect(listReads).toBe(2);
  });

  it('names the runs an event changes: a session only when it starts or ends, a card and a send through their targets', () => {
    const run = workstreamDto();
    const named = (
      type: DaemonEvent['type'],
      entityType: DaemonEvent['entityType'],
      data: DaemonEvent['data'],
    ) => runsOf(daemonEvent({ type, entityType, entityId: 'x_1', data }));
    const ofSession = (type: DaemonEvent['type']) =>
      named(type, 'session', { workstreamId: run.id });
    expect(ofSession('session.started')).toEqual([run.id]);
    expect(ofSession('session.ended')).toEqual([run.id]);
    expect(ofSession('session.activity')).toEqual([]);
    expect(ofSession('session.context')).toEqual([]);
    const targets = { workstreamIds: [run.id] };
    expect(named('inbox.opened', 'inbox', targets)).toEqual([run.id]);
    expect(named('inbox.changed', 'inbox', targets)).toEqual([run.id]);
    expect(named('stakeholder_send.changed', 'stakeholder_send', targets)).toEqual([run.id]);
    expect(named('inbox.changed', 'inbox', {})).toEqual([]);
  });

  it('names no run list for any event: a run changes by patching its row', () => {
    const keys = [...Object.values(INVALIDATIONS), ...Object.values(EVENT_INVALIDATIONS)].flat();
    expect(keys.filter((key) => key[0] === 'workstreams')).toEqual([]);
  });

  it('reads no task or goal list again for an event a session sends once per tool call', () => {
    const ofSession = (type: DaemonEvent['type']) =>
      invalidationsFor(daemonEvent({ type, entityType: 'session', entityId: 'ses_1' }));
    expect(ofSession('session.activity')).toEqual([]);
    expect(ofSession('session.context')).toEqual([]);
    expect(ofSession('session.started')).toContainEqual(['tasks']);
  });

  it('builds ws and wss stream URLs', () => {
    expect(eventStreamUrl({ url: 'http://127.0.0.1:4317', token: 'secret' }, 7, 't k')).toBe(
      'ws://127.0.0.1:4317/events/stream?after=7&ticket=t+k',
    );
    expect(eventStreamUrl({ url: 'https://example.test', token: 'secret' }, 0, 't')).toBe(
      'wss://example.test/events/stream?after=0&ticket=t',
    );
  });
});
