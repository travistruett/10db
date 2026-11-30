import { describe, expect, it } from 'vitest';
import { parseContainerList, sessionContainers, type EngineContainer } from './lane-containers';

const START_MS = Date.parse('2026-11-30T12:00:00Z');
const AFTER = START_MS / 1000 + 30;
const CHECKOUT = '/Users/me/Projects/app';
const TEMP = '/private/tmp/10db-abc123';

/** One running container as the engine lists it, parsed. */
function container(
  name: string,
  created: number,
  mounts: readonly string[],
  labels: Readonly<Record<string, string>> = {},
): EngineContainer {
  const [parsed] = parseContainerList(
    [
      {
        Id: `id-${name}`,
        Names: [`/${name}`],
        Image: 'postgres:17',
        Created: created,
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
  if (parsed === undefined) throw new Error('not parsed');
  return parsed;
}

const names = (list: readonly EngineContainer[]): string[] => list.map((c) => c.names[0] ?? '');

describe('the containers a session started', () => {
  const list = [
    container('before', START_MS / 1000 - 60, [CHECKOUT]),
    container('slack', START_MS / 1000 - 1, [TEMP]),
    container('temp', AFTER, [`${TEMP}/pg`]),
    container('checkout', AFTER, [`${CHECKOUT}/db`]),
    container('host-mnt', AFTER, [`/host_mnt${CHECKOUT}`]),
    container('compose', AFTER, [], { 'com.docker.compose.project.working_dir': CHECKOUT }),
    container('sibling', AFTER, [`${CHECKOUT}x`]),
    container('elsewhere', AFTER, ['/Users/me/other']),
  ];

  it('stops what is tied to its temp dir or its own copy, names what is tied to a shared folder, and leaves the rest', () => {
    const own = sessionContainers(list, {
      since: START_MS,
      checkout: [CHECKOUT],
      tempDirs: [TEMP],
      ownCopy: true,
    });
    expect
      .soft(names(own.stop).sort())
      .toEqual(['/checkout', '/compose', '/host-mnt', '/slack', '/temp'].sort());
    expect.soft(own.name).toEqual([]);

    const shared = sessionContainers(list, {
      since: START_MS,
      checkout: [CHECKOUT],
      tempDirs: [TEMP],
      ownCopy: false,
    });
    expect.soft(names(shared.stop).sort()).toEqual(['/slack', '/temp']);
    expect.soft(names(shared.name).sort()).toEqual(['/checkout', '/compose', '/host-mnt'].sort());
    // An engine's answer that is no listing is refused, never read as an empty one.
    expect(() => parseContainerList({ message: 'page not found' }, '/s')).toThrow();
  });
});
