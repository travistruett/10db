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
  it('names a stack of the project that now runs from the copy, and never one that only went away', async () => {
    // An unnamed compose file in a subfolder: its project is its folder's name, and no name was ever read.
    const db = container('a1', 'infra-db-1', 'Infra', `${ROOT}/infra`);
    const other = container('b1', 'elsewhere-web-1', 'elsewhere', '/somewhere/else');

    expect(
      await verdict([
        [db, other],
        [db, other],
      ]),
    ).toBeNull();
    // `compose up` from the copy recreated it: a new container of the same project, running from the copy.
    expect(
      await verdict([
        [db, other],
        [container('a2', 'infra-db-1', 'infra', COPY, [`${COPY}/data`]), other],
      ]),
    ).toBe('infra');
    // The builder's own `down`, or a crash, during the proof: gone, and the copy runs nothing of it.
    expect(await verdict([[db, other], [other]])).toBeNull();
    // An engine that can't be read says nothing, so nothing looks gone.
    const flaky = watchStacks(
      (() => {
        let reads = 0;
        return {
          list: () =>
            (reads += 1) === 1
              ? Promise.resolve({ containers: [db], failed: [] })
              : Promise.reject(new Error('no engine')),
        };
      })(),
      [ROOT],
    );
    await flaky.before();
    expect(await flaky.after(COPY)).toBeNull();
    // A stack from somewhere else is not the project's, whatever it does.
    expect(
      await verdict([
        [db, other],
        [db, container('b2', 'elsewhere-web-1', 'elsewhere', COPY)],
      ]),
    ).toBeNull();
  });
});
