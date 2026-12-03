import { describe, expect, it } from 'vitest';
import {
  ownedStacks,
  removeComposeStack,
  type ComposeEngine,
  type ComposeStack,
} from './compose-stacks';
import {
  parseContainerList,
  parseStartedAt,
  type EngineContainer,
  type ListedContainer,
} from './lane-containers';

const SOCKET = '/var/run/docker.sock';
const CHECKOUT = '/Users/me/.10db/worktrees/abc/copy';
const YOUR_FOLDER = '/Users/me/Projects/app';
const TEMP = '/private/tmp/10db-abc123';
const PROJECT = 'com.docker.compose.project';
const WORKING_DIR = 'com.docker.compose.project.working_dir';

/** A container the engine lists, as the session's end sees it once it is judged started. */
function started(name: string, labels: Readonly<Record<string, string>>): EngineContainer {
  const [listed] = parseContainerList(
    [{ Id: `id-${name}`, Names: [`/${name}`], Labels: labels }],
    SOCKET,
  );
  if (listed === undefined) throw new Error('not parsed');
  return { ...listed, startedAt: parseStartedAt({ State: { StartedAt: '2026-12-02T10:00:00Z' } }) };
}

const stack = (project: string, workingDir: string): ComposeStack => ({
  project,
  workingDir,
  socket: SOCKET,
});

describe('the compose projects a session started', () => {
  const containers = [
    started('own-copy', { [PROJECT]: 'amp144-6suq9b', [WORKING_DIR]: `${CHECKOUT}/e2e` }),
    started('own-copy-db', { [PROJECT]: 'amp144-6suq9b', [WORKING_DIR]: `${CHECKOUT}/e2e` }),
    started('temp', { [PROJECT]: 'scratch', [WORKING_DIR]: `${TEMP}/stack` }),
    // The builder's own stack, in the folder everyone shares, and a bare container.
    started('main', { [PROJECT]: 'app', [WORKING_DIR]: YOUR_FOLDER }),
    started('bare', {}),
    // A project whose file is elsewhere, though it mounts the copy.
    started('elsewhere', { [PROJECT]: 'other', [WORKING_DIR]: '/Users/me/other' }),
  ];

  it('are the ones whose folder is its temp dir or its own copy, each once, and never Your folder’s', () => {
    const scope = { since: 0, checkout: [CHECKOUT], tempDirs: [TEMP] };
    expect(ownedStacks(containers, { ...scope, ownCopy: true })).toEqual([
      stack('amp144-6suq9b', `${CHECKOUT}/e2e`),
      stack('scratch', `${TEMP}/stack`),
    ]);
    // The same checkout shared with others is not the session's own.
    expect(ownedStacks(containers, { ...scope, checkout: [YOUR_FOLDER], ownCopy: false })).toEqual([
      stack('scratch', `${TEMP}/stack`),
    ]);
  });
});

/** An engine holding what compose made: containers (with their folder), networks and volumes by project. */
function fakeEngine(world: {
  containers: { name: string; project: string; dir: string }[];
  networks: { id: string; project: string }[];
  volumes: { name: string; project: string }[];
  /** A volume that refuses to go. */
  stuck?: string;
}): ComposeEngine {
  const listed = (c: { name: string; project: string; dir: string }): ListedContainer => ({
    id: c.name,
    names: [`/${c.name}`],
    image: 'postgres',
    binds: [],
    composeDir: c.dir,
    composeProject: c.project,
    socket: SOCKET,
  });
  return {
    containersOf: (_socket, project) =>
      Promise.resolve(world.containers.filter((c) => c.project === project).map(listed)),
    removeContainer: (container) => {
      world.containers = world.containers.filter((c) => c.name !== container.id);
      return Promise.resolve();
    },
    networksOf: (_socket, project) =>
      Promise.resolve(world.networks.filter((n) => n.project === project).map((n) => n.id)),
    removeNetwork: (_socket, id) => {
      world.networks = world.networks.filter((n) => n.id !== id);
      return Promise.resolve();
    },
    volumesOf: (_socket, project) =>
      Promise.resolve(world.volumes.filter((v) => v.project === project).map((v) => v.name)),
    removeVolume: (_socket, name) => {
      if (name === world.stuck) return Promise.reject(new Error('volume is in use'));
      world.volumes = world.volumes.filter((v) => v.name !== name);
      return Promise.resolve();
    },
  };
}

describe('removing a compose project', () => {
  const world = () => ({
    containers: [
      { name: 'mine-db', project: 'amp144-6suq9b', dir: `${CHECKOUT}/e2e` },
      { name: 'mine-web', project: 'amp144-6suq9b', dir: `${CHECKOUT}/e2e` },
      { name: 'main-db', project: 'app', dir: YOUR_FOLDER },
      {
        name: 'rival-db',
        project: 'amps-board-pack-qa',
        dir: '/Users/me/.10db/worktrees/abc/other',
      },
    ],
    networks: [
      { id: 'n-mine', project: 'amp144-6suq9b' },
      { id: 'n-main', project: 'app' },
    ],
    volumes: [
      { name: 'mine_data', project: 'amp144-6suq9b' },
      { name: 'app_data', project: 'app' },
      { name: 'rival_data', project: 'amps-board-pack-qa' },
    ],
  });

  it('takes its containers, networks and volumes and nothing of the main stack or another task’s', async () => {
    const w = world();
    const result = await removeComposeStack(
      fakeEngine(w),
      stack('amp144-6suq9b', `${CHECKOUT}/e2e`),
    );
    expect(result).toMatchObject({ containers: 2, networks: 1, volumes: 1, failures: [] });
    expect(w.containers.map((c) => c.name)).toEqual(['main-db', 'rival-db']);
    expect(w.networks.map((n) => n.id)).toEqual(['n-main']);
    expect(w.volumes.map((v) => v.name)).toEqual(['app_data', 'rival_data']);
  });

  it('leaves a project’s networks and volumes whole when its name holds a container from another folder', async () => {
    const w = world();
    const result = await removeComposeStack(
      fakeEngine(w),
      stack('amps-board-pack-qa', `${CHECKOUT}/e2e`),
    );
    expect(result).toMatchObject({ containers: 0, sharedName: true, failures: [] });
    expect(w.containers.map((c) => c.name)).toContain('rival-db');
    expect(w.volumes.map((v) => v.name)).toContain('rival_data');
  });

  it('reports what it could not remove, and is safe to run again', async () => {
    const w: Parameters<typeof fakeEngine>[0] = { ...world(), stuck: 'mine_data' };
    const mine = stack('amp144-6suq9b', `${CHECKOUT}/e2e`);
    const first = await removeComposeStack(fakeEngine(w), mine);
    expect(first.failures).toEqual(['volume mine_data: volume is in use']);
    delete w.stuck;
    const again = await removeComposeStack(fakeEngine(w), mine);
    expect(again).toMatchObject({ containers: 0, volumes: 1, failures: [] });
  });
});
