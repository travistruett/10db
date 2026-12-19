import { LinearVia, type ProjectId } from '@10db/contracts';
import { createTestStore, seedProject } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { createLinearSignIns } from './linear-sign-ins';

describe('createLinearSignIns', () => {
  it('shows no connector to a project that has the Linear one off, read or unread', async () => {
    const { store, close } = createTestStore();
    const off = seedProject(store, { name: 'alpha' });
    const on = seedProject(store, { name: 'beta' });
    let names: string[] | undefined = ['claude.ai Linear'];
    let keyed: ProjectId | null = null;
    const signIns = createLinearSignIns({
      state: createStateStore(store, createEventBus()),
      plan: () => ({
        stdio: {},
        remote: {},
        leftOut: [],
        connectorsOn: true,
        connectorsOff: [],
      }),
      // Read only for an account 10db signs in itself, which this world has none of.
      mcpSignIns: { list: () => Promise.reject(new Error('not read')) },
      connectorNames: () => names,
      connectorsOff: (projectId) => (projectId === off.id ? ['claude.ai Linear'] : []),
      keyed: (projectId) => projectId === keyed,
    });
    const rowFor = async (projectId: ProjectId) => (await signIns.list(projectId)).rows[0];

    const switchedOff = { via: LinearVia.None, unchecked: false, connectorOff: true };
    expect(await rowFor(off.id)).toMatchObject(switchedOff);
    expect(await rowFor(on.id)).toMatchObject({ via: LinearVia.Connector });
    names = undefined;
    expect(await rowFor(off.id)).toMatchObject(switchedOff);
    expect(await rowFor(on.id)).toMatchObject({ via: LinearVia.None, unchecked: true });
    // A project's key is its whole Linear connection: its account reads as reaching Linear whatever its
    // connectors say, other projects are untouched, and a read for a session that never gets the key ignores it.
    keyed = off.id;
    expect(await rowFor(off.id)).toMatchObject({
      via: LinearVia.Server,
      signedIn: true,
      keyed: true,
    });
    expect(await rowFor(on.id)).not.toHaveProperty('keyed');
    expect((await signIns.list(off.id, { withoutKey: true })).rows[0]).toMatchObject(switchedOff);
    close();
  });
});
