import { describe, expect, it } from 'vitest';
import { watchStacks, type ContainerLister } from './takeover';

type Listed = Awaited<ReturnType<ContainerLister['list']>>['containers'][number];

const ROOT = '/work/shop';
const COPY = '/work/copies/amber-fox';

const container = (
  id: string,
  name: string,
  project: string,
  composeDir: string | null,
  binds: string[] = [],
): Listed => ({
  id,
  names: [`/${name}`],
  image: 'img',
  binds,
  composeDir,
  composeProject: project,
  socket: '/engine.sock',
});

/** The container engine is a boundary we don't own: a list that changes between the two reads. */
function engine(...reads: Listed[][]): ContainerLister {
  let at = 0;
  return {
    list: () => {
      const containers = reads[Math.min(at, reads.length - 1)] ?? [];
      at += 1;
      return Promise.resolve({ containers, failed: [] });
    },
  };
}

async function verdict(reads: Listed[][]): Promise<string | null> {
  const watch = watchStacks(engine(...reads), [ROOT]);
  await watch.before();
  return watch.after(COPY);
}

describe('the takeover check', () => {
  it('names a stack started from the project folder that was recreated, is gone, or now runs from the copy', async () => {
    // An unnamed compose file in a subfolder: its project is its folder's name, and no name was ever read.
    const db = container('a1', 'infra-db-1', 'Infra', `${ROOT}/infra`);
    const other = container('b1', 'elsewhere-web-1', 'elsewhere', '/somewhere/else');

    expect(
      await verdict([
        [db, other],
        [db, other],
      ]),
    ).toBeNull();
    // `compose up` from the copy recreated it: a new id under the same name.
    expect(
      await verdict([
        [db, other],
        [container('a2', 'infra-db-1', 'infra', `${ROOT}/infra`), other],
      ]),
    ).toBe('infra');
    // `--remove-orphans`, `down` or a setup that stopped the stack: gone.
    expect(await verdict([[db, other], [other]])).toBe('infra');
    // The same project now binds a path in the copy.
    expect(
      await verdict([
        [db, other],
        [container('a1', 'infra-db-1', 'infra', COPY, [`${COPY}/data`])],
      ]),
    ).toBe('infra');
    // A stack from somewhere else is not the project's, whatever it does.
    expect(
      await verdict([
        [db, other],
        [db, container('b2', 'elsewhere-web-1', 'elsewhere', COPY)],
      ]),
    ).toBeNull();
  });
});
