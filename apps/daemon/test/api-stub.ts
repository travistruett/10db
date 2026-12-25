import { NONE_ANSWERED_BY_AGENTS, type DaemonEvent } from '@10db/contracts';
import type { ApiServices } from '../src/api/services';

/** What the services that answer give unless a test says otherwise; every other one throws. */
const answered: Partial<ApiServices> = {
  listProjects: () => [],
  listArchivedProjects: () => [],
  listTasks: () => [],
  listTaskWindow: () => [],
  settleSizing: () => Promise.resolve(),
  listWorkstreams: () => [],
  listWorkstreamSkips: () => [],
  listInbox: () => [],
  pageActivity: () => ({ rows: [], next: null }),
  activityAttention: () => ({ since: null }),
  ruleStats: () => ({ since: new Date(0).toISOString(), rules: [] }),
  tellAgentChange: () => () => undefined,
  eventsAfter: () => [] as DaemonEvent[],
  subscribe: () => () => undefined,
  subscribeLive: () => () => undefined,
  openChats: () => [],
  nestedChats: () => [],
  recentChats: () => [],
  sessionsSettings: () => ({
    notifyReplies: true,
    terminalApp: 'terminal',
    editorApp: 'default',
  }),
  yourWatchpoints: () => [],
  projectWatchpoints: () => ({ effective: [], entries: [] }),
  watchpointCost: () => [],
  watchpointCoverage: () => Promise.resolve([]),
  yourWatchpointCoverage: () => Promise.resolve([]),
  bandTrial: () => ({ arms: [], looks: { a: 0, c: 0 } }),
  keepAwake: () => ({ mode: 'while_running', active: false, reachable: false }),
  missingRepos: () => [],
  offsiteBackup: () => ({ folder: null, found: [], notesFolder: '/notes', last: null }),
  capacitySettings: () => ({
    machineLaneCap: 4,
    diskFloorGb: 20,
    memoryFloorGb: 2,
    gateSlots: 1,
    unreadable: [],
  }),
  status: () => ({ lines: [], busy: null }),
  admission: () => ({
    holds: [],
    freeBytes: null,
    diskFloorBytes: 20_000_000_000,
    memory: { pressure: null, engineFreeBytes: null, floorBytes: 2_000_000_000 },
    lanesRunning: 0,
    machineLaneCap: 4,
  }),
  lanePermissions: () => ({ autoMode: true }),
  inboxDelegation: () => ({ delegation: null, answeredByAgents: NONE_ANSWERED_BY_AGENTS }),
  eventsHead: () => 0,
  openChecks: () => [],
  shipTogether: () => null,
  listTaskAttachments: () => [],
  listTaskLinks: () => [],
  taskLinearPosts: () => ({ link: null, followUpOf: null, posts: [] }),
  listAccounts: () => [],
  connectingAccount: () => null,
};

export function stubServices(overrides: Partial<ApiServices> = {}): ApiServices {
  const stubbed: Partial<ApiServices> = { ...answered, ...overrides };
  const services = new Proxy(stubbed, {
    get(target, name, receiver): unknown {
      if (typeof name === 'symbol' || name in target) return Reflect.get(target, name, receiver);
      return () => {
        throw new Error(`not stubbed: ${name}`);
      };
    },
  });
  // The proxy answers every member of the interface, so the type holds for any service a route calls.
  return services as ApiServices;
}

/** The API's sharing deps for a test that never shares: no port, no lists, no devices, no tickets. */
export const noSharing = {
  listenPort: () => null,
  share: { allowlists: () => null, hostLogin: () => null },
  devices: { authenticate: () => null, isActive: () => false },
  tickets: {
    spend: () => null,
    issue: () => ({ ticket: 'stub', expiresAt: '2026-01-01T00:00:30.000Z' }),
  },
  sockets: {
    add: () => () => undefined,
    closeDevice: () => undefined,
    closeListener: () => undefined,
  },
};
