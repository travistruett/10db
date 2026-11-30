import { describe, expect, it } from 'vitest';
import {
  parseContainerList,
  parseStartedAt,
  sessionContainers,
  type EngineContainer,
} from './lane-containers';

const START_MS = Date.parse('2026-11-30T12:00:00Z');
const AFTER = START_MS + 30_000;
const LONG_BEFORE = START_MS - 3_600_000;
const CHECKOUT = '/Users/me/Projects/app';
const TEMP = '/private/tmp/10db-abc123';
const COMPOSE_DIR = 'com.docker.compose.project.working_dir';

/** The engine's own spelling of a time: RFC 3339 with nanoseconds. */
const engineTime = (ms: number): string => new Date(ms).toISOString().replace('Z', '456789Z');

/** One running container as the engine lists and inspects it, parsed. */
function container(
  name: string,
  times: { readonly created?: number; readonly started: number },
  mounts: readonly string[],
  labels: Readonly<Record<string, string>> = {},
): EngineContainer {
  const [listed] = parseContainerList(
    [
      {
        Id: `id-${name}`,
        Names: [`/${name}`],
        Image: 'postgres:17',
        Created: Math.floor((times.created ?? times.started) / 1000),
        Mounts: [
          ...mounts.map((Source) => ({ Type: 'bind', Source, Destination: '/w' })),
          { Type: 'volume', Source: '/var/lib/docker/volumes/data/_data', Destination: '/data' },
        ],
        Labels: labels,
        State: 'running',
      },
    ],
    '/var/run/docker.sock',
  );
  if (listed === undefined) throw new Error('not parsed');
  const startedAt = parseStartedAt({
    Id: listed.id,
    State: { Status: 'running', StartedAt: engineTime(times.started) },
  });
  return { ...listed, startedAt };
}

const names = (list: readonly EngineContainer[]): string[] =>
  list.map((c) => c.names[0] ?? '').sort();

describe('the containers a session started', () => {
  const list = [
    container('before', { started: START_MS - 60_000 }, [CHECKOUT]),
    container('slack', { started: START_MS - 1_000 }, [TEMP]),
    container('temp', { started: AFTER }, [`${TEMP}/pg`]),
    container('checkout', { started: AFTER }, [`${CHECKOUT}/db`]),
    container('host-mnt', { started: AFTER }, [`/host_mnt${CHECKOUT}`]),
    // An earlier session's container, stopped at its end and started again by this one.
    container('restarted', { created: LONG_BEFORE, started: AFTER }, [CHECKOUT]),
    container('compose', { started: AFTER }, [CHECKOUT], { [COMPOSE_DIR]: `${CHECKOUT}/stack` }),
    container('compose-restarted', { created: LONG_BEFORE, started: AFTER }, [], {
      [COMPOSE_DIR]: CHECKOUT,
    }),
    container('compose-temp', { started: AFTER }, [], { [COMPOSE_DIR]: TEMP }),
    container('sibling', { started: AFTER }, [`${CHECKOUT}x`]),
    container('elsewhere', { started: AFTER }, ['/Users/me/other']),
  ];

  it('stops what is tied to its temp dir or its own copy, names a shared folder’s and a copy’s compose stack, and leaves the rest', () => {
    const own = sessionContainers(list, {
      since: START_MS,
      checkout: [CHECKOUT],
      tempDirs: [TEMP],
      ownCopy: true,
    });
    expect
      .soft(names(own.stop))
      .toEqual(['/checkout', '/compose-temp', '/host-mnt', '/restarted', '/slack', '/temp']);
    // The task's later steps reuse a stack started from the copy.
    expect.soft(names(own.name)).toEqual(['/compose', '/compose-restarted']);

    const shared = sessionContainers(list, {
      since: START_MS,
      checkout: [CHECKOUT],
      tempDirs: [TEMP],
      ownCopy: false,
    });
    expect.soft(names(shared.stop)).toEqual(['/compose-temp', '/slack', '/temp']);
    expect
      .soft(names(shared.name))
      .toEqual(['/checkout', '/compose', '/compose-restarted', '/host-mnt', '/restarted']);
    // An engine's answer that is no listing or no start time is refused, never read as empty.
    expect.soft(() => parseContainerList({ message: 'page not found' }, '/s')).toThrow();
    expect.soft(() => parseStartedAt({ State: { StartedAt: 'soon' } })).toThrow();
    expect(() => parseStartedAt({ message: 'No such container' })).toThrow();
  });
});
