import { describe, expect, it } from 'vitest';
import type { ListedContainer, ParkEngine } from '../sandbox';
import { copyDocker, standingContainers, stillStanding } from './copy-docker';

const COPY = '/work/copies/amber-fox';
const SHOP = '/work/shop';

const container = (
  id: string,
  project: string | null,
  composeDir: string | null,
  binds: string[] = [],
): ListedContainer => ({
  id,
  names: [`/${id}`],
  image: 'img',
  binds,
  composeDir,
  composeProject: project,
  socket: '/engine.sock',
});

type Listing = Awaited<ReturnType<ParkEngine['list']>>;
/** The container engine is a boundary we don't own: one that lists `containers`, or answers as `how` says. */
const engine = (containers: ListedContainer[], how: Partial<Listing> = {}) => ({
  list: (): Promise<Listing> => Promise.resolve({ containers, failed: [], ...how }),
});
const silent = { list: (): Promise<Listing> => Promise.reject(new Error('no answer')) };

const infra = container('infra-1', 'Infra', `${SHOP}/infra`);
const ownStack = container('own-1', 'amber-fox', COPY);

/** What the teardown may do once `before` stood and `after` is what the engine lists at the end. */
async function verdict(before: Parameters<typeof standingContainers>[0], after: typeof before) {
  return copyDocker(after, { path: COPY, standing: await standingContainers(before) });
}

describe('what a proof’s teardown may do with Docker', () => {
  it('keeps it from every stack that stood before the copy, and gives it the copy’s own', async () => {
    const rows: [string, typeof silent, typeof silent, object][] = [
      ['nothing stood', engine([]), engine([ownStack]), { kind: 'own' }],
      ['its own stack beside one', engine([infra]), engine([infra, ownStack]), { kind: 'own' }],
      [
        'its own container with no stack',
        engine([infra]),
        engine([infra, container('db', null, null)]),
        { kind: 'own' },
      ],
      [
        'a stack recreated from the copy',
        engine([infra]),
        engine([container('infra-2', 'infra', COPY), ownStack]),
        { kind: 'taken', project: 'infra' },
      ],
      [
        'a stack an earlier copy had taken',
        engine([container('infra-2', 'infra', '/work/copies/old-owl')]),
        engine([container('infra-3', 'infra', COPY)]),
        { kind: 'taken', project: 'infra' },
      ],
      [
        'a stack that now mounts the copy',
        engine([infra]),
        engine([container('infra-1', 'infra', `${SHOP}/infra`, [`${COPY}/data`])]),
        { kind: 'taken', project: 'infra' },
      ],
      ['a stack reused as it was', engine([infra]), engine([infra]), { kind: 'withheld' }],
      [
        'a new stack from elsewhere',
        engine([infra]),
        engine([infra, container('x', 'x', '/elsewhere')]),
        { kind: 'withheld' },
      ],
      ['unreadable before', silent, engine([ownStack]), { kind: 'withheld' }],
      [
        'no engine before',
        engine([], { noEngine: true }),
        engine([ownStack]),
        { kind: 'withheld' },
      ],
      ['unreadable now', engine([infra]), silent, { kind: 'withheld' }],
      [
        'one engine of two unreadable now',
        engine([infra]),
        engine([ownStack], { failed: [{ socket: '/two.sock', error: new Error('late') }] }),
        { kind: 'withheld' },
      ],
    ];
    for (const [name, before, after, expected] of rows)
      expect(await verdict(before, after), name).toEqual(expected);
    // A copy that proves nothing is not held to any of it.
    expect(await copyDocker(silent, { path: COPY, standing: null })).toEqual({ kind: 'own' });

    // A stack the builder brought up while the copy's setup ran stood before its start.
    const late = await stillStanding(
      engine([infra, ownStack]),
      await standingContainers(engine([])),
      COPY,
    );
    expect(late).toEqual({ containers: [], projects: ['infra'] });
    expect(await copyDocker(engine([infra]), { path: COPY, standing: late })).toEqual({
      kind: 'withheld',
    });
  });
});
