import { parseProjectFile } from '@10db/contracts';
import { setProjectFile } from '@10db/db';
import type { ComposeEngine, CopyStacks } from '../src/sandbox';
import type { DeliveryHarness } from './delivery-harness';

/** A project whose 10db.json names a copy profile whose teardown is `command`. */
export function withProfile(h: DeliveryHarness, command = 'true'): void {
  const text = JSON.stringify({
    actions: {},
    copy: {
      compose: { files: ['compose.yml'], web: { service: 'proxy', port: 80 } },
      teardown: { name: 'Drop', command },
    },
  });
  h.state.write((c) => {
    setProjectFile(c, h.project.id, parseProjectFile(text));
  });
}

/** The socket the engine's one container answers on. */
export const STACK_SOCKET = '/var/run/docker.sock';

/**
 * The engine's view of a copy's stack, and what removing it did, in order. `folder` and `fails` are
 * read at each call, for a folder made later and a removal that is refused only for a while.
 */
export function engines(
  folder: () => string,
  options: { down?: boolean; fails?: () => boolean } = {},
) {
  const events: string[] = [];
  const stacks: CopyStacks = {
    containersOf: () =>
      Promise.resolve({
        engineDown: options.down === true,
        containers:
          options.down === true
            ? []
            : [
                {
                  id: 'web',
                  socket: STACK_SOCKET,
                  project: 'p',
                  service: 'proxy',
                  workingDir: folder(),
                  running: true,
                  ports: [],
                },
              ],
      }),
    stackOnPort: () => Promise.resolve([]),
  };
  const compose: ComposeEngine = {
    containersOf: (socket, project) =>
      Promise.resolve([
        {
          id: 'web',
          names: ['/web'],
          image: 'app',
          binds: [],
          composeDir: folder(),
          composeProject: project,
          socket,
        },
      ]),
    removeContainer: () => {
      events.push('removed');
      return options.fails?.() === true ? Promise.reject(new Error('refused')) : Promise.resolve();
    },
    networksOf: () => Promise.resolve([]),
    removeNetwork: () => Promise.resolve(),
    volumesOf: () => Promise.resolve([]),
    removeVolume: () => Promise.resolve(),
  };
  return { events, stacks, compose };
}
