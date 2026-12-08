import { describe, expect, it } from 'vitest';
import { watchStacks, type ContainerLister } from './takeover';

type Listed = Awaited<ReturnType<ContainerLister['list']>>['containers'][number];

const container = (id: string, name: string, project: string, binds: string[] = []): Listed => ({
  id,
  names: [`/${name}`],
  image: 'img',
  binds,
  composeDir: null,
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

describe('the takeover check', () => {
  it('names a watched stack whose container was recreated, or that now mounts the copy, and no other', async () => {
    const db = container('a1', 'amps-db-1', 'amps');
    const web = container('b1', 'other-web-1', 'other');
    const mine = [db, web];
    const folder = '/work/copies/amber-fox';

    // The builder's own containers are as they were: nothing took over.
    const untouched = watchStacks(engine(mine, mine), ['amps']);
    await untouched.before();
    expect(await untouched.after(folder)).toBeNull();

    // `compose up` from the copy recreated a watched container under the same name.
    const recreated = watchStacks(engine(mine, [container('a2', 'amps-db-1', 'amps'), web]), [
      'amps',
    ]);
    await recreated.before();
    expect(await recreated.after(folder)).toBe('amps');

    // A watched stack's container now binds a path in the copy's folder.
    const mounted = watchStacks(
      engine(mine, [container('a1', 'amps-db-1', 'amps', [`${folder}/data`])]),
      ['amps'],
    );
    await mounted.before();
    expect(await mounted.after(folder)).toBe('amps');

    // A stack nobody named is not watched, whatever it does.
    const unwatched = watchStacks(
      engine(mine, [container('b2', 'other-web-1', 'other', [`${folder}/x`])]),
      ['amps'],
    );
    await unwatched.before();
    expect(await unwatched.after(folder)).toBeNull();
  });
});
