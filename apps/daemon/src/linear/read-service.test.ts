import {
  ExternalKind,
  LinearReadsInput,
  type LinearReadIdentity,
  type ProjectDto,
  type TaskDto,
} from '@10db/contracts';
import {
  createTestStore,
  getAppSetting,
  insertTask,
  seedProject,
  setAppSetting,
  setTaskExternal,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryKeychain } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { KeychainError, type Keychain } from '../environment';
import { createLinearReadService, LinearKeyUnusableError } from './read-service';

const IDENTITY: LinearReadIdentity = {
  workspaceId: 'workspace-1',
  workspaceName: 'Acme',
  viewerId: 'viewer-1',
  viewerName: 'Builder',
};

function response(data: unknown): Response {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function identityResponse(identity: LinearReadIdentity): Response {
  return response({
    organization: { id: identity.workspaceId, name: identity.workspaceName },
    viewer: { id: identity.viewerId, name: identity.viewerName },
  });
}

function snapshotResponse(): Response {
  return response({
    issue: {
      id: 'issue-1',
      identifier: 'AMP-101',
      title: 'Read exactly',
      description: null,
      team: { id: 'team-1', organization: { id: 'workspace-1' } },
      state: { id: 'state-2', name: 'Needs counsel', type: 'triage', position: 2 },
      labels: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
      comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
      inverseRelations: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
      relations: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    },
  });
}

function operationOf(init: RequestInit | undefined): string {
  if (typeof init?.body !== 'string') throw new Error('missing GraphQL request body');
  const parsed = z.object({ query: z.string() }).parse(JSON.parse(init.body));
  return /query\s+(\w+)/u.exec(parsed.query)?.[1] ?? '';
}

function trackedKeychain(): {
  readonly keychain: Keychain;
  readonly secrets: Map<string, string>;
  failRemove: boolean;
} {
  const secrets = new Map<string, string>();
  let failRemove = false;
  const control = {
    get failRemove() {
      return failRemove;
    },
    set failRemove(value: boolean) {
      failRemove = value;
    },
    keychain: {
      ...createMemoryKeychain(),
      read: (account: string) => secrets.get(account) ?? null,
      readAsync: (account: string) => Promise.resolve(secrets.get(account) ?? null),
      write: (account: string, secret: string) => {
        secrets.set(account, secret);
      },
      remove: (account: string) => {
        if (failRemove) throw new KeychainError('Keychain unavailable');
        secrets.delete(account);
      },
      items: () =>
        Promise.resolve([...secrets.keys()].map((account) => ({ account, label: null }))),
    },
    secrets,
  } satisfies { keychain: Keychain; secrets: Map<string, string>; failRemove: boolean };
  return control;
}

let store: Store;
let closeStore: () => void;
let state: StateStore;
let project: ProjectDto;
let task: TaskDto;

beforeEach(() => {
  ({ store, close: closeStore } = createTestStore());
  state = createStateStore(store, createEventBus());
  project = seedProject(store, { name: 'linear reads' });
  task = store.write((ctx) =>
    insertTask(ctx, project.id, {
      title: 'Read the issue',
      acceptanceCriteria: ['Issue is current'],
      areas: ['api'],
      external: {
        kind: ExternalKind.Linear,
        id: 'AMP-1',
        issueId: 'issue-1',
        url: 'https://linear.app/acme/issue/AMP-1',
      },
    }),
  ).value;
});

afterEach(() => {
  closeStore();
});

describe('Linear read settings', () => {
  it('lets only one racing verified save commit and retries last-use cleanup after restart', async () => {
    expect(LinearReadsInput.parse({ revision: 0, action: 'connect', apiKey: 'lin_api_a' })).toEqual(
      { revision: 0, action: 'connect', apiKey: 'lin_api_a' },
    );
    const firstIdentity = Promise.withResolvers<Response>();
    const secondIdentity = Promise.withResolvers<Response>();
    const send: typeof fetch = (_input, init) => {
      const authorization = new Headers(init?.headers).get('Authorization');
      if (authorization === 'lin_api_a') return firstIdentity.promise;
      if (authorization === 'lin_api_b') return secondIdentity.promise;
      throw new Error('unexpected credential');
    };
    const keys = trackedKeychain();
    const bus = createEventBus();
    const changes: string[] = [];
    bus.subscribe((event) => {
      if (event.entityType === 'app_setting') changes.push(event.entityId);
    });
    const service = createLinearReadService({
      state: createStateStore(store, bus),
      keychain: keys.keychain,
      send,
    });
    service.start();
    expect(getAppSetting(state.db, 'linear.reads')).toBeUndefined();

    const first = service.setLinearReads(project.id, {
      revision: 0,
      action: 'connect',
      apiKey: 'lin_api_a',
    });
    const second = service.setLinearReads(project.id, {
      revision: 0,
      action: 'connect',
      apiKey: 'lin_api_b',
    });
    firstIdentity.resolve(identityResponse(IDENTITY));
    const connected = await first;
    secondIdentity.resolve(identityResponse({ ...IDENTITY, viewerId: 'viewer-2' }));

    await expect(second).rejects.toThrow(/changed/u);
    expect(connected).toMatchObject({ revision: 1, current: { viewerId: 'viewer-1' } });
    expect([...keys.secrets.values()]).toEqual(['lin_api_a']);

    keys.failRemove = true;
    await expect(
      service.setLinearReads(project.id, { revision: 1, action: 'disconnect' }),
    ).resolves.toMatchObject({ revision: 2, current: null });
    expect([...keys.secrets.values()]).toEqual(['lin_api_a']);

    keys.failRemove = false;
    createLinearReadService({ state, keychain: keys.keychain, send }).start();
    expect([...keys.secrets.values()]).toEqual([]);
    expect(changes).toEqual(['linear.reads', 'linear.reads']);

    const malformed = {
      revision: 2,
      connections: [
        {
          id: 'connection-unsafe',
          account: 'slack-bot:team-1',
          ...IDENTITY,
        },
      ],
      projects: { [project.id]: 'connection-unsafe' },
      pendingDeletion: ['artificial-analysis-api-key'],
    };
    keys.secrets.set('slack-bot:team-1', 'xoxb-unrelated');
    keys.secrets.set('artificial-analysis-api-key', 'aa-unrelated');
    state.write((ctx) => {
      setAppSetting(ctx, 'linear.reads', malformed);
    });
    expect(() => {
      service.start();
    }).not.toThrow();
    expect(getAppSetting(state.db, 'linear.reads')).toEqual(malformed);
    expect([...keys.secrets.keys()].sort()).toEqual([
      'artificial-analysis-api-key',
      'slack-bot:team-1',
    ]);
    expect(() => service.getLinearReads(project.id)).toThrow(/cannot read the saved/u);
    const invalidSnapshot = await service.snapshot(task.id);
    expect(invalidSnapshot?.kind).toBe('missing');
    if (invalidSnapshot?.kind === 'missing')
      expect(invalidSnapshot.reason).toMatch(/cannot read the saved/u);
  });

  it('keeps an unusable project binding off the MCP fallback until disconnected', async () => {
    const keys = trackedKeychain();
    const service = createLinearReadService({
      state,
      keychain: keys.keychain,
      send: () => Promise.resolve(identityResponse({ ...IDENTITY, workspaceName: '' })),
    });
    state.write((ctx) => {
      setAppSetting(ctx, 'linear.reads', {
        revision: 1,
        connections: [],
        projects: { [project.id]: 'missing' },
        pendingDeletion: [],
      });
    });
    expect(service.getLinearReads(project.id)).toMatchObject({ unavailable: true, current: null });
    await expect(service.snapshot(task.id)).resolves.toMatchObject({ kind: 'missing' });
    await expect(service.checkLinearReads(project.id)).rejects.toThrow(/unavailable/u);
    await service.setLinearReads(project.id, { action: 'disconnect', revision: 1 });
    await expect(service.snapshot(task.id)).resolves.toBeNull();
  });

  it('checks exact links, rejects a changed viewer and drops a snapshot made stale by relinking', async () => {
    let identity = IDENTITY;
    let snapshotGate: ReturnType<typeof Promise.withResolvers<Response>> | null = null;
    let snapshotStarted: ReturnType<typeof Promise.withResolvers<true>> | null = null;
    let revoked = false;
    let calls = 0;
    const send: typeof fetch = (_input, init) => {
      calls += 1;
      switch (operationOf(init)) {
        case 'LinearReadIdentity':
          if (revoked) return Promise.resolve(new Response(null, { status: 401 }));
          return Promise.resolve(identityResponse(identity));
        case 'LinearReadTeams':
          return Promise.resolve(
            response({
              teams: {
                nodes: [
                  {
                    id: 'team-1',
                    name: 'Product',
                    states: {
                      nodes: [
                        {
                          id: 'state-2',
                          name: 'Needs counsel',
                          type: 'triage',
                          position: 2,
                          archivedAt: null,
                        },
                        {
                          id: 'state-1',
                          name: 'Todo',
                          type: 'unstarted',
                          position: 1,
                          archivedAt: null,
                        },
                      ],
                      pageInfo: { hasNextPage: false, endCursor: null },
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            }),
          );
        case 'LinearReadIssues':
          return Promise.resolve(
            response({
              issues: {
                nodes: [
                  {
                    id: 'issue-1',
                    identifier: 'AMP-101',
                    team: { id: 'team-1' },
                    state: { id: 'state-2', name: 'Needs counsel', type: 'triage', position: 2 },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            }),
          );
        case 'LinearReadSnapshot':
          snapshotStarted?.resolve(true);
          return snapshotGate?.promise ?? Promise.resolve(snapshotResponse());
        default:
          throw new Error(`unexpected operation ${operationOf(init)}`);
      }
    };
    const keychain = createMemoryKeychain();
    const service = createLinearReadService({ state, keychain, send });
    await service.setLinearReads(project.id, {
      revision: 0,
      action: 'connect',
      apiKey: 'lin_api_test',
    });

    await expect(service.checkLinearReads(project.id)).resolves.toEqual({
      revision: 1,
      teams: [
        {
          id: 'team-1',
          name: 'Product',
          states: [
            { id: 'state-1', name: 'Todo', type: 'unstarted', position: 1 },
            { id: 'state-2', name: 'Needs counsel', type: 'triage', position: 2 },
          ],
        },
      ],
      links: [
        {
          taskId: task.id,
          key: 'AMP-1',
          issue: {
            id: 'issue-1',
            identifier: 'AMP-101',
            teamId: 'team-1',
            state: { id: 'state-2', name: 'Needs counsel', type: 'triage', position: 2 },
          },
        },
      ],
    });
    const directSnapshot = await service.snapshot(task.id);
    expect(directSnapshot?.kind).toBe('read');
    if (directSnapshot?.kind === 'read')
      expect(directSnapshot.text).toContain('# AMP-101: Read exactly');

    identity = { ...IDENTITY, workspaceName: '' };
    await expect(
      service.setLinearReads(project.id, { revision: 1, action: 'connect', apiKey: 'lin_api_bad' }),
    ).rejects.toMatchObject({ code: 'upstream' });
    expect(service.getLinearReads(project.id)).toMatchObject({
      revision: 1,
      current: { workspaceName: IDENTITY.workspaceName },
    });
    identity = { ...IDENTITY, viewerId: 'viewer-other', viewerName: 'Someone else' };
    await expect(service.checkLinearReads(project.id)).rejects.toThrow(
      /different workspace or viewer/u,
    );
    identity = IDENTITY;
    revoked = true;
    await expect(service.checkLinearReads(project.id)).rejects.toMatchObject({
      name: 'UpstreamError',
      code: 'upstream',
      message: 'Linear rejected the connection.',
    });
    await expect(
      service.setLinearReads(project.id, {
        revision: 1,
        action: 'connect',
        apiKey: 'lin_api_revoked',
      }),
    ).rejects.toMatchObject({ name: 'UpstreamError', code: 'upstream' });
    expect(service.getLinearReads(project.id)).toMatchObject({
      revision: 1,
      current: { viewerId: 'viewer-1' },
    });
    revoked = false;

    snapshotGate = Promise.withResolvers<Response>();
    snapshotStarted = Promise.withResolvers<true>();
    const reading = service.snapshot(task.id);
    await snapshotStarted.promise;
    state.write((ctx) => {
      setTaskExternal(ctx, task.id, {
        kind: ExternalKind.Linear,
        id: 'AMP-2',
        issueId: 'issue-2',
        url: 'https://linear.app/acme/issue/AMP-2',
      });
    });
    snapshotGate.resolve(snapshotResponse());
    await expect(reading).resolves.toEqual({
      kind: 'missing',
      reason: 'Linear read connections changed. Reload the setting and try again.',
    });

    state.write((ctx) => {
      setAppSetting(ctx, `linear-reporter.${project.id}`, { on: false, note: '' });
    });
    const beforeDisabledRead = calls;
    await expect(service.snapshot(task.id)).resolves.toEqual({
      kind: 'missing',
      reason: 'Off: Linear is off for this project.',
    });
    expect(calls).toBe(beforeDisabledRead);
  });
  it('hands a project its key for a session only while it is the saved one in use, and never stores it elsewhere', async () => {
    let identity = IDENTITY;
    let status = 200;
    const keys = trackedKeychain();
    const service = createLinearReadService({
      state,
      keychain: keys.keychain,
      send: () =>
        Promise.resolve(
          status === 200 ? identityResponse(identity) : new Response(null, { status }),
        ),
    });
    expect(service.keyed(project.id)).toBe(false);
    await service.setLinearReads(project.id, {
      revision: 0,
      action: 'connect',
      apiKey: 'lin_api_secret',
    });
    expect(service.keyed(project.id)).toBe(true);
    // Only the Keychain holds the key: the saved setting names an account, never the secret.
    expect(JSON.stringify(getAppSetting(state.db, 'linear.reads'))).not.toContain('lin_api_secret');

    const use = await service.useKey(project.id);
    expect(use.apiKey).toBe('lin_api_secret');
    expect(use.current()).toBe(true);
    // Linear off for the project stops every use of it, and switching it back on resumes.
    state.write((ctx) => {
      setAppSetting(ctx, `linear-reporter.${project.id}`, { on: false, note: '' });
    });
    expect(use.current()).toBe(false);
    await expect(service.useKey(project.id)).rejects.toThrow(/Off: Linear is off/u);
    state.write((ctx) => {
      setAppSetting(ctx, `linear-reporter.${project.id}`, { on: true, note: '' });
    });
    expect(use.current()).toBe(true);

    // A saved key that cannot be used never falls back: each way names the key and where to replace it.
    identity = { ...IDENTITY, viewerId: 'viewer-2' };
    await expect(service.useKey(project.id)).rejects.toThrow(LinearKeyUnusableError);
    await expect(service.useKey(project.id)).rejects.toThrow(
      /different workspace or viewer. Replace it under Settings › This Project › Linear/u,
    );
    identity = IDENTITY;
    status = 401;
    await expect(service.useKey(project.id)).rejects.toThrow(/refused by Linear/u);
    status = 200;
    const [account] = [...keys.secrets.keys()];
    keys.secrets.clear();
    expect(account).toBeDefined();
    await expect(service.useKey(project.id)).rejects.toThrow(/gone from the Keychain/u);
    expect(service.keyed(project.id)).toBe(true);

    // Disconnecting ends the use at once, and the project is back on its account's sign-in.
    keys.secrets.set(account ?? '', 'lin_api_secret');
    const again = await service.useKey(project.id);
    // Another project's key is no change to this one.
    const other = seedProject(store, { name: 'another project' });
    await service.setLinearReads(other.id, {
      revision: 1,
      action: 'connect',
      apiKey: 'lin_api_other',
    });
    expect(again.current()).toBe(true);
    await service.setLinearReads(project.id, { revision: 2, action: 'disconnect' });
    expect(again.current()).toBe(false);
    expect(service.keyed(project.id)).toBe(false);
  });
});
