import {
  ANSWERER_HEADER,
  Answerer,
  EvalSuiteKey,
  McpServerName,
  ProjectDto,
  TaskDto,
  mintId,
} from '@10db/contracts';
import { defineWebSocketHelper } from 'hono/ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient } from '../../test/api-client';
import { startDaemonWithProfiles } from '../../test/daemon-with-profiles';
import { createTempRepo, tempDir } from '../../test/fixtures';
import type { RunningDaemon } from '../daemon';
import { Listener } from '../listeners';
import { FakeAdapter } from '../sessions';
import { ACTIONS } from './actions';
import { createApp, type ApiDeps } from './app';

/**
 * Every route that changes something and reads no body, with why. A route whose handler reads a body,
 * even an optional one, never goes here: it belongs in the walk below.
 */
const NO_BODY: Readonly<Record<string, string>> = {
  'POST /projects/:projectId/archive': 'the path names the project to archive',
  'POST /projects/:projectId/restore': 'the path names the project to restore',
  'POST /projects/:projectId/mcp-servers/review': 'reviews the servers the repository declares',
  'POST /projects/:projectId/workbench-setup': 'sets up the project the path names',
  'POST /projects/:projectId/network-hosts/scan': 'scans the project the path names',
  'POST /projects/:projectId/evals/assess': 'assesses the project the path names',
  'POST /projects/:projectId/evals/live/runs/:runId/stop': 'the path names the run to stop',
  'POST /projects/:projectId/evals/sweeps/:sweepId/stop': 'the path names the sweep to stop',
  'POST /projects/:projectId/hazard-assessment/look-again': 'reads the repository again',
  'POST /projects/:projectId/integrations/linear/convention': "reads the project's own docs",
  'POST /projects/:projectId/integrations/linear/reads/check': 'checks the saved connection',
  'POST /projects/:projectId/pictures/sign-in-check': 'checks the saved sign-in',
  'POST /projects/:projectId/onboarding/background': 'a press on the project in the path',
  'POST /projects/:projectId/onboarding/retry': 'a press on the project in the path',
  'POST /projects/:projectId/onboarding/task': 'a press on the project in the path',
  'POST /projects/:projectId/onboarding/keep-hosts': 'a press on the project in the path',
  'POST /projects/:projectId/onboarding/not-now': 'a press on the project in the path',
  'POST /projects/:projectId/onboarding/stop': 'a press on the project in the path',
  'POST /projects/:projectId/preview/sign-in': 'signs in with the saved dev login',
  'POST /projects/:projectId/preview/restart': 'the path names the preview to restart',
  'DELETE /projects/:projectId/hook-approvals/:hash': 'the path names the approval',
  'DELETE /projects/:projectId/kept-off-hooks/:hash': 'the path names the hook',
  'DELETE /projects/:projectId/trust-grants/:grantId': 'the path names the grant',
  'DELETE /projects/:projectId/icon': 'the path names the project',
  'DELETE /projects/:projectId/hazard-assessment/additions/:additionId':
    'the path names the addition',
  'DELETE /projects/:projectId/network-hosts/:host': 'the path names the host',
  'POST /radar/runs/:id/archive': 'the path names the run',
  'POST /radar/runs/:id/unarchive': 'the path names the run',
  'POST /radar/findings/:id/reopen': 'the path names the finding',
  'POST /radar/topics/:id/conversation': 'the path names the topic',
  'POST /radar/topics/:id/save': 'saves the draft the daemon already holds',
  'POST /radar/topics/:id/pause': 'the path names the topic',
  'POST /radar/topics/:id/resume': 'the path names the topic',
  'POST /radar/topics/:id/run': 'the path names the topic',
  'DELETE /radar/topics/:id': 'the path names the topic',
  'POST /conversations/:conversationId/takeover': 'the path names the conversation',
  'POST /conversations/:conversationId/takeover/command': 'the path names the conversation',
  'POST /conversations/:conversationId/hand-back': 'the path names the conversation',
  'POST /conversations/:conversationId/send-now': 'sends the message already waiting',
  'POST /conversations/:conversationId/stop': 'the path names the conversation',
  'POST /chats/:chatId/pull-request': 'opens one from the commits the chat has',
  'POST /chats/:chatId/merge': "merges the chat's own pull request",
  'POST /chats/:chatId/unarchive': 'the path names the chat',
  'POST /chats/:chatId/plan': 'the path names the chat',
  'POST /chats/:chatId/second-opinions/draft': "opens the chat's one draft",
  'DELETE /chats/:chatId/files/:fileId': 'the path names the file',
  'POST /second-opinions/:id/ask': 'asks with the draft the daemon already holds',
  'POST /second-opinions/:id/cancel': 'the path names the second opinion',
  'POST /shapes/:shapeId/attachments/:attachmentId/figma/open': 'the path names the frame',
  'POST /shapes/:shapeId/accepts/:acceptId/undo': 'the path names the accept',
  'POST /shapes/:shapeId/tasks/:taskId/split': 'the path names the task',
  'POST /shapes/:shapeId/proposals/:proposalId/restore': 'the path names the proposal',
  'POST /shapes/:shapeId/proposals/:proposalId/drop': 'the path names the proposal',
  'POST /goals/:goalId/discuss': 'the path names the goal',
  'POST /tasks/:taskId/discuss': 'the path names the task',
  'POST /inbox/:id/discuss': 'the path names the card',
  'POST /goals/:goalId/remove-draft': 'the path names the goal',
  'POST /sharing/certificate': "asks for this Mac's own certificate",
  'POST /sharing/connect': 'connects this Mac',
  'POST /review-router/test': 'tests the router already connected',
  'DELETE /review-router': 'disconnects the one router',
  'POST /review-router/setup': 'starts the one sign-in',
  'DELETE /review-router/setup': 'ends the one sign-in',
  'POST /review-links/revoke-all': 'revokes every link',
  'POST /review-links/:id/new-link': 'the path names the link',
  'POST /review-links/:id/end-sessions': 'the path names the link',
  'POST /review-links/:id/extend': 'the daemon works out the new end',
  'POST /review-links/:id/start-over': 'the path names the link',
  'DELETE /review-links/:id': 'the path names the link',
  'POST /devices/pairing-code': 'mints a code',
  'DELETE /devices/me': 'the credential names the device',
  'DELETE /devices/me/push': 'the credential names the device',
  'DELETE /devices/:deviceId': 'the path names the device',
  'POST /passes/:passId/abandon': 'the path names the pass',
  'POST /passes/:passId/close/continue': 'continues the close already under way',
  'POST /passes/:passId/tasks/:taskId/sign-off': 'the path names the page',
  'DELETE /passes/:passId/tasks/:taskId/sign-off': 'the path names the page',
  'POST /tasks/:taskId/split-pull-request': 'the path names the task',
  'POST /tasks/:taskId/turns/:turnId/opened': 'the path names the turn',
  'POST /tasks/:taskId/thread/:messageId/send-to-agent': 'the path names the message',
  'POST /tasks/:taskId/attachments/:attachmentId/open': 'the path names the file',
  'POST /tasks/:taskId/stop': 'the path names the task',
  'POST /tasks/:taskId/hold': 'the path names the task',
  'POST /tasks/:taskId/reopen': 'the path names the task',
  'POST /tasks/:taskId/run-next': 'the path names the task',
  'DELETE /tasks/:taskId/preview': 'the path names the task',
  'POST /tasks/:taskId/open-in-editor': 'the path names the task',
  'DELETE /tasks/:taskId/kept-work': 'the path names the task',
  'DELETE /tasks/:taskId/attachments/:attachmentId': 'the path names the file',
  'DELETE /tasks/:taskId/links/:linkId': 'the path names the link',
  'DELETE /tasks/:taskId/linear-link': 'the path names the task',
  'POST /batches/:batchId/ship': 'the path names the batch',
  'POST /batches/:batchId/abandon': 'the path names the batch',
  'POST /accounts/:accountId/resume': 'the path names the account',
  'POST /accounts/:accountId/archive': 'the path names the account',
  'POST /accounts/:accountId/test': 'tests the saved credential',
  'POST /accounts/:accountId/connect': 'starts a sign-in for the account in the path',
  'DELETE /accounts/:accountId/connect': 'cancels the sign-in under way',
  'DELETE /people/:personId': 'the path names the person',
  'POST /github/signin': 'starts the one sign-in',
  'DELETE /github/signin': 'cancels the one sign-in',
  'DELETE /slack/workspaces/:teamId': 'the path names the workspace',
  'POST /inbox/:id/take-back': 'the path names the card',
  'POST /inbox/:id/keep-waiting': 'the path names the card',
  'DELETE /playbook/move-report': 'dismisses the one report',
  'DELETE /kinds/:kindId': 'the path names the kind',
  'DELETE /benchmarks/key': 'removes the one key',
  'POST /benchmarks/sync': 'syncs everything',
  'POST /models/refresh': 'refreshes everything',
  'POST /workstreams/:id/cancel': 'the path names the workstream',
  'POST /workstreams/:id/skips/run': 'its one choice is in the query',
  'POST /activity/seen': 'marks everything seen',
  'POST /activity/:seq/undo': 'the path names the row',
  'PUT /activity/:seq/ask-next-time': 'the path names the row',
  'DELETE /activity/:seq/ask-next-time': 'the path names the row',
  'POST /system/agents/:tool/fetch-again': 'the path names the agent',
  'POST /settings/self-update/install-now': 'installs the update already fetched',
  'POST /settings/self-update/dismiss-updated': 'dismisses the one notice',
  'POST /events/ticket': 'mints a ticket',
};

const UI = 'ui-token-for-tests';
const MAIN_PORT = 4317;
const SHARE_HOST = 'mac.tail1234.ts.net:4319';

/** A dependency that is always there: every call on it answers itself, so a handler runs on past it. */
const anything: unknown = new Proxy(() => undefined, {
  get: (_target, key) => (key === 'then' ? undefined : anything),
  apply: () => anything,
});

/** The app alone, with every optional service present, so no route answers 501 before its body. */
const app = createApp({
  startedAt: new Date(0),
  allowedOrigins: [],
  token: UI,
  listenPort: () => MAIN_PORT,
  share: {
    allowlists: () => ({ hosts: [SHARE_HOST], origins: [] }),
    hostLogin: () => 'me@example.com',
  },
  devices: { authenticate: () => null, isActive: () => false },
  tickets: { spend: () => null, issue: () => ({ ticket: 'stub', expiresAt: '' }) },
  sockets: {
    add: () => () => undefined,
    closeDevice: () => undefined,
    closeListener: () => undefined,
  },
  // The stand-in answers every call there is, which no type can say.
  services: anything as ApiDeps['services'],
  ...(Object.fromEntries(
    [
      'remote',
      'reviewRouter',
      'routerSetup',
      'reviewLinks',
      'radar',
      'taskRemoval',
      'push',
      'selfUpdate',
      'screens',
    ].map((name) => [name, anything]),
  ) as Partial<ApiDeps>),
  upgradeWebSocket: defineWebSocketHelper(() => new Response(null, { status: 426 })) as never,
  mcp: () => Promise.resolve(new Response()),
  onUnexpectedError: () => undefined,
});

const MUTATING = ['POST', 'PUT', 'PATCH', 'DELETE'];
const routes = [
  ...new Set(
    app.routes.filter((r) => MUTATING.includes(r.method)).map((r) => `${r.method} ${r.path}`),
  ),
].sort();

/** What `:id` names, by the start of the path it is in. */
const ID_OF = {
  '/radar/findings/': 'ResearchFinding',
  '/radar/runs/': 'ResearchRun',
  '/radar/topics/': 'ResearchTopic',
  '/decisions/': 'Decision',
  '/principles/': 'Principle',
  '/proposals/': 'Proposal',
  '/second-opinions/': 'SecondOpinion',
  '/review-links/': 'ReviewLink',
  '/inbox/': 'InboxItem',
  '/workstreams/': 'Workstream',
} as const;

/** A value each path parameter's schema accepts: a bad one's 400 would hide a missing body check. */
const PARAMS: Readonly<Record<string, (path: string) => string>> = {
  id: (path) => {
    const named = Object.entries(ID_OF).find(([start]) => path.startsWith(start));
    if (!named) throw new Error(`Say in ID_OF what :id names in ${path}`);
    return mintId(named[1]);
  },
  projectId: () => mintId('Project'),
  taskId: () => mintId('Task'),
  accountId: () => mintId('Account'),
  acceptId: () => mintId('ShapeAccept'),
  additionId: () => 'addition',
  attachmentId: (path) => mintId(path.startsWith('/tasks/') ? 'TaskAttachment' : 'ShapeAttachment'),
  batchId: () => mintId('Batch'),
  chatId: () => mintId('Chat'),
  columnId: () => mintId('BoardColumn'),
  conversationId: () => mintId('Conversation'),
  decisionId: () => mintId('Decision'),
  deviceId: () => mintId('Device'),
  fileId: () => mintId('ConversationFile'),
  findingId: () => mintId('ShapeFinding'),
  goalId: () => mintId('Goal'),
  grantId: () => mintId('TrustGrant'),
  hash: () => 'a'.repeat(64),
  host: () => 'index.crates.io',
  itemId: () => mintId('QaChecklistItem'),
  kindId: () => mintId('Kind'),
  linkId: () => mintId('TaskLink'),
  messageId: () => mintId('ConversationItem'),
  name: () => McpServerName.parse('server'),
  passId: () => mintId('Pass'),
  personId: () => mintId('Person'),
  personaId: () => mintId('Persona'),
  precedentId: () => mintId('TrustPrecedent'),
  principleId: () => mintId('Principle'),
  profileId: () => mintId('ModelProfile'),
  proposalId: () => mintId('ShapeProposal'),
  requestId: () => 'request',
  runId: () => mintId('EvalLiveRun'),
  seq: () => '1',
  service: () => 'linear',
  shapeId: () => mintId('Shape'),
  suiteKey: () => EvalSuiteKey.parse('suite'),
  sweepId: () => mintId('EvalSweep'),
  teamId: () => 'T1',
  tool: () => 'claude',
  turnId: () => mintId('PassTurn'),
};

/** A route's method and a path it answers, with the rows given in place of made-up IDs. */
function requestOf(route: string, rows: Readonly<Record<string, string>> = {}) {
  const [method = '', pattern = ''] = route.split(' ');
  const path = pattern.replace(/:([A-Za-z]+)/g, (_match, name: string) => {
    const value = rows[name] ?? PARAMS[name]?.(pattern);
    if (value === undefined) throw new Error(`Give :${name} a value in PARAMS for ${route}`);
    return value;
  });
  return { method, path };
}

/** A request to the app alone. Its length is declared, so only a handler reads its body. */
function toApp(route: string, body: string, listener: Listener = Listener.Main) {
  const { method, path } = requestOf(route);
  const host = listener === Listener.Share ? SHARE_HOST : `127.0.0.1:${String(MAIN_PORT)}`;
  const request = new Request(`http://${host}${path}`, {
    method,
    headers: {
      Host: host,
      // Pairing is how a device gets its credential, so it carries none.
      ...(listener === Listener.Share ? {} : { Authorization: `Bearer ${UI}` }),
      [ANSWERER_HEADER]: Answerer.Builder,
      'Content-Type': 'application/json',
      'Content-Length': String(body.length),
    },
    body,
  });
  return { request, answer: app.request(request, undefined, { listener }) };
}

// An array, and text that is not JSON. The array holds a null because an empty one is a valid list.
const MALFORMED = ['[null]', '{not json'];
/** Routes the test daemon can't serve: pairing is the share listener's, and it has no review road. */
const ON_APP_ALONE: Readonly<Record<string, Listener>> = {
  'POST /devices/pair': Listener.Share,
  'POST /review-links/:id/notes/sent': Listener.Main,
};

describe('the body of every route that changes something', () => {
  let data: { path: string; cleanup(): void };
  let repo: { path: string; cleanup(): void };
  let daemon: RunningDaemon;
  beforeEach(async () => {
    data = tempDir('request bodies');
    repo = createTempRepo();
    daemon = await startDaemonWithProfiles({
      sandbox: null,
      dataDir: data.path,
      port: 0,
      adapter: new FakeAdapter({}),
      logLevel: 'error',
      caffeinate: () => null,
      watch: false,
      tickMs: 3_600_000,
    });
  });
  afterEach(async () => {
    await daemon.stop();
    repo.cleanup();
    data.cleanup();
  });

  // A file upload takes any bytes: its 400 here is for the missing `?name=`, not for its body.
  it('is refused with a 400 when malformed, and writes nothing', async () => {
    const api = apiClient(daemon.url, daemon.token);
    const project = await api.post('/projects', ProjectDto, {
      name: 'demo',
      repoPath: repo.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
      title: 't',
      acceptanceCriteria: ['x'],
      areas: ['src'],
      dependsOn: [],
    });
    const rowCounts = () =>
      ['projects', 'tasks', 'conversation_items'].map((table) =>
        daemon.state.db.$client.prepare(`SELECT count(*) FROM ${table}`).pluck().get(),
      );
    const before = rowCounts();

    const notRefused: string[] = [];
    for (const route of routes.filter((r) => !(r in NO_BODY))) {
      const { method, path } = requestOf(route, { projectId: project.id, taskId: task.id });
      const listener = ON_APP_ALONE[route];
      for (const body of MALFORMED) {
        const res = await (listener === undefined
          ? fetch(`${daemon.url}${path}`, {
              method,
              headers: {
                Authorization: `Bearer ${daemon.token}`,
                [ANSWERER_HEADER]: Answerer.Builder,
                'Content-Type': 'application/json',
              },
              body,
            })
          : toApp(route, body, listener).answer);
        await res.arrayBuffer();
        if (res.status !== 400) notRefused.push(`${route} (${body}) -> ${String(res.status)}`);
      }
    }

    expect(notRefused).toEqual([]);
    expect(rowCounts()).toEqual(before);
  });
});

describe('the table of actions', () => {
  it('has a body for every route that reads one, and for no other', () => {
    const described = Object.entries(ACTIONS).flatMap(([route, { body }]) =>
      body === undefined ? [] : [route],
    );
    expect(described.sort()).toEqual(routes.filter((route) => !(route in NO_BODY)));
  });
});

describe('the routes named as having no body', () => {
  it('are all served, and none reads the body it is sent', async () => {
    const reads = async (route: string) => {
      const { request, answer } = toApp(route, '{}');
      // A guard's refusal or a missing service would leave the body unread whatever the handler does.
      expect([401, 403, 404, 421, 501], route).not.toContain((await answer).status);
      return request.bodyUsed;
    };
    // The probe sees a read through a validator, and one by hand.
    expect(await reads('POST /projects')).toBe(true);
    expect(await reads('POST /tasks/:taskId/close')).toBe(true);

    expect(Object.keys(NO_BODY).filter((route) => !routes.includes(route))).toEqual([]);
    const readers: string[] = [];
    for (const route of Object.keys(NO_BODY)) if (await reads(route)) readers.push(route);
    expect(readers).toEqual([]);
  });
});
