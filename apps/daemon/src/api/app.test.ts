import {
  ANSWERER_HEADER,
  Answerer,
  SKILL_VERSION_HEADER,
  DevUiConnectionDto,
  JudgeDecision,
  mintId,
} from '@10db/contracts';
import { defineWebSocketHelper } from 'hono/ws';
import { describe, expect, it } from 'vitest';
import { devUiMayRead } from '../screens';
import { AGENT_SKILL_ALLOWED, AGENT_SKILL_REFUSAL } from './agent-skill-access';
import { BUILDER_ONLY_SETTING_REFUSAL, BUILDER_ONLY_SETTINGS } from './builder-only-settings';
import { createApp, MAX_BODY_BYTES } from './app';

const TOKEN = 'ui-token-for-tests';
const SKILL_TOKEN = 'agent-skill-token-for-tests';
const startedAt = new Date('2026-10-13T12:00:00.000Z');

import type { Tickets } from '../devices';
import type { CredentialDeps } from './credential';
import { noSharing, stubServices } from '../../test/api-stub';

// A helper that never upgrades: it answers 426 so a test can tell the route was reached.
const noUpgrade = defineWebSocketHelper(() => new Response(null, { status: 426 }));

function app(
  services = stubServices(),
  onUnexpectedError: (error: unknown) => void = () => undefined,
  skillVersion: string | null = null,
  tickets: CredentialDeps['tickets'] & Pick<Tickets, 'issue'> = noSharing.tickets,
) {
  return createApp({
    ...noSharing,
    tickets,
    skillVersion,
    onUnexpectedError,
    startedAt,
    allowedOrigins: ['http://localhost:1420'],
    token: TOKEN,
    agentSkillToken: SKILL_TOKEN,
    services,
    upgradeWebSocket: noUpgrade,
    mcp: () => Promise.resolve(new Response('mcp')),
    builderMcp: () => Promise.resolve(new Response('builder')),
  });
}
const auth = { headers: { Authorization: `Bearer ${TOKEN}` } };

describe('the skill version check', () => {
  it('answers 401 before it compares versions', async () => {
    const res = await app(stubServices(), undefined, 'aaaaaaaaaaaa').request('/projects', {
      headers: { [SKILL_VERSION_HEADER]: 'bbbbbbbbbbbb' },
    });
    expect(res.status).toBe(401);
  });
});

describe('who answered a card', () => {
  const cardId = mintId('InboxItem');
  async function answeredAs(headers: Record<string, string>): Promise<Answerer | null> {
    let recorded: Answerer | null = null;
    const services = stubServices({
      answerInbox: (_id, _answer, answerer) => {
        recorded = answerer;
        throw new Error('stop after recording');
      },
    });
    await app(services).request(`/inbox/${cardId}/answer`, {
      method: 'POST',
      headers: { ...auth.headers, ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ choice: 'Yes' }),
    });
    return recorded;
  }

  it('records a caller that does not say it is the builder as an agent', async () => {
    expect(await answeredAs({})).toBe(Answerer.Agent);
    expect(await answeredAs({ [ANSWERER_HEADER]: Answerer.Rule })).toBe(Answerer.Agent);
    expect(await answeredAs({ [ANSWERER_HEADER]: Answerer.Builder })).toBe(Answerer.Builder);
  });

  it("records the skill's token as an agent whatever headers it sends", async () => {
    const skill = { Authorization: `Bearer ${SKILL_TOKEN}` };
    expect(await answeredAs({ ...skill, [ANSWERER_HEADER]: Answerer.Builder })).toBe(
      Answerer.Agent,
    );
    expect(
      await answeredAs({
        ...skill,
        [ANSWERER_HEADER]: Answerer.Builder,
        [SKILL_VERSION_HEADER]: 'any',
      }),
    ).toBe(Answerer.Agent);
  });

  it("lets only the builder's own client turn delegation on or off", async () => {
    let reached = 0;
    const services = stubServices({
      setInboxDelegation: () => {
        reached += 1;
        return { delegation: null };
      },
    });
    const put = (headers: Record<string, string>) =>
      app(services).request('/settings/inbox-delegation', {
        method: 'PUT',
        headers: { ...auth.headers, ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ delegation: null }),
      });
    expect((await put({})).status).toBe(403);
    expect(
      (
        await put({
          Authorization: `Bearer ${SKILL_TOKEN}`,
          [ANSWERER_HEADER]: Answerer.Builder,
        })
      ).status,
    ).toBe(403);
    expect(reached).toBe(0);
    expect((await put({ [ANSWERER_HEADER]: Answerer.Builder })).status).toBe(200);
    expect(reached).toBe(1);
  });

  it('lets only the builder widen what agents may do', async () => {
    const calls = { patchProject: 0, patchJudge: 0 };
    const services = stubServices({
      patchProject: () => {
        calls.patchProject += 1;
        throw new Error('reached patchProject');
      },
      patchJudge: () => {
        calls.patchJudge += 1;
        throw new Error('reached patchJudge');
      },
    });
    const api = app(services);
    const builder = { ...auth.headers, [ANSWERER_HEADER]: Answerer.Builder };
    const send = (method: string, path: string, headers: Record<string, string>, body: object) =>
      api.request(path, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const refusal = JSON.stringify(BUILDER_ONLY_SETTING_REFUSAL);

    for (const route of Object.keys(BUILDER_ONLY_SETTINGS)) {
      const [method = '', pattern = ''] = route.split(' ');
      const path = pattern.replace(/:(\w+)/g, (_, name: string) => `${name}-1`);
      const bare = await send(method, path, auth.headers, {});
      expect(bare.status, route).toBe(403);
      expect(await bare.text(), route).toBe(refusal);
      const agent = { ...auth.headers, [ANSWERER_HEADER]: Answerer.Agent };
      expect((await send(method, path, agent, {})).status, route).toBe(403);
      const skill = { Authorization: `Bearer ${SKILL_TOKEN}`, [ANSWERER_HEADER]: Answerer.Builder };
      expect((await send(method, path, skill, {})).status, route).toBe(403);
      expect(await (await send(method, path, builder, {})).text(), route).not.toBe(refusal);
    }

    const project = `/projects/${mintId('Project')}`;
    const widened = await send('PATCH', project, auth.headers, { sandboxDocker: true });
    expect(widened.status).toBe(403);
    expect(await widened.text()).toBe(refusal);
    expect(calls.patchProject).toBe(0);
    await send('PATCH', project, auth.headers, { name: 'x' });
    expect(calls.patchProject).toBe(1);
    await send('PATCH', project, builder, { sandboxDocker: true });
    expect(calls.patchProject).toBe(2);

    const floor = { decisions: { [JudgeDecision.CrossesLimit]: { floor: 0.5 } } };
    const judge = await send('PATCH', '/judge', auth.headers, floor);
    expect(judge.status).toBe(403);
    expect(await judge.text()).toBe(refusal);
    expect(calls.patchJudge).toBe(0);
    await send('PATCH', '/judge', builder, floor);
    expect(calls.patchJudge).toBe(1);
  });

  it("refuses the skill's token every builder-side route, and only those", async () => {
    const calls = {
      approve: 0,
      lanes: 0,
      removeHost: 0,
      runSkips: 0,
      connect: 0,
      liveSystems: 0,
      patchChat: 0,
    };
    const services = stubServices({
      approveYourMcpServer: () => {
        calls.approve += 1;
        throw new Error('reached approveYourMcpServer');
      },
      connectService: () => {
        calls.connect += 1;
        throw new Error('reached connectService');
      },
      setLiveSystems: () => {
        calls.liveSystems += 1;
        throw new Error('reached setLiveSystems');
      },
      patchChat: () => {
        calls.patchChat += 1;
        throw new Error('reached patchChat');
      },
      setLanePermissions: (autoMode) => {
        calls.lanes += 1;
        return { autoMode };
      },
      removeNetworkHost: () => {
        calls.removeHost += 1;
        throw new Error('reached removeNetworkHost');
      },
      runSkippedCalls: () => {
        calls.runSkips += 1;
        throw new Error('reached runSkippedCalls');
      },
    });
    const api = app(services);
    const skill = { Authorization: `Bearer ${SKILL_TOKEN}` };
    const send = (method: string, path: string, headers: Record<string, string>, body?: object) =>
      api.request(path, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const hostPath = `/projects/${mintId('Project')}/network-hosts/api.example.com`;
    const refused: [string, string, object?][] = [
      ['POST', '/devices/pairing-code'],
      ['PUT', '/sharing', { enabled: true }],
      ['DELETE', `/devices/${mintId('Device')}`],
      ['POST', '/settings/trust/mcp-servers/approve', {}],
      ['PUT', '/settings/lane-permissions', { autoMode: true }],
      ['DELETE', hostPath],
      ['POST', `/workstreams/${mintId('Workstream')}/skips/run?routine=true`],
      ['POST', '/settings/connect/linear', { projectId: mintId('Project') }],
      ['PUT', `/projects/${mintId('Project')}/live-systems`, { liveSystems: [] }],
      ['PATCH', `/chats/${mintId('Chat')}`, { fullAccess: true }],
    ];
    for (const [method, path, body] of refused)
      expect((await send(method, path, skill, body)).status, `${method} ${path}`).toBe(403);
    expect(calls).toEqual({
      approve: 0,
      lanes: 0,
      removeHost: 0,
      runSkips: 0,
      connect: 0,
      liveSystems: 0,
      patchChat: 0,
    });

    expect((await send('POST', '/devices/pairing-code', auth.headers)).status).toBe(501);
    const lanes = await send(
      'PUT',
      '/settings/lane-permissions',
      { ...auth.headers, [ANSWERER_HEADER]: Answerer.Builder },
      { autoMode: true },
    );
    expect(lanes.status).toBe(200);
    await send('DELETE', hostPath, auth.headers);
    expect(calls).toMatchObject({ lanes: 1, removeHost: 1 });

    expect((await send('GET', '/projects', skill)).status).toBe(200);
    expect((await send('PATCH', `/tasks/${mintId('Task')}`, skill, {})).status).not.toBe(403);
  });

  it("refuses the skill's token every route it doesn't call, and a project's settings", async () => {
    const calls = {
      patchProject: 0,
      patchAccount: 0,
      acceptProposal: 0,
      retirePrinciple: 0,
      startEvalLive: 0,
    };
    const services = stubServices({
      evalLiveBilling: () =>
        Promise.resolve({
          accounts: [],
          provider: null,
          keyEnv: null,
          keyFile: null,
          payKinds: [],
          accountId: null,
          estimateUsd: null,
          defaultCapUsd: 1,
          keyLimitUsd: null,
          keyLimitRemainingUsd: null,
        }),
      startEvalLive: () => {
        calls.startEvalLive += 1;
        throw new Error('reached startEvalLive');
      },
      patchProject: () => {
        calls.patchProject += 1;
        throw new Error('reached patchProject');
      },
      patchAccount: () => {
        calls.patchAccount += 1;
        throw new Error('reached patchAccount');
      },
      acceptProposal: () => {
        calls.acceptProposal += 1;
        throw new Error('reached acceptProposal');
      },
      retirePrinciple: () => {
        calls.retirePrinciple += 1;
        throw new Error('reached retirePrinciple');
      },
    });
    const api = app(services);
    const skill = { Authorization: `Bearer ${SKILL_TOKEN}` };
    const send = (method: string, path: string, body?: object) =>
      api.request(path, {
        method,
        headers: { ...skill, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const project = `/projects/${mintId('Project')}`;
    const liveRuns = `${project}/evals/quality/live/runs`;
    const refused: [string, string, object?][] = [
      // A live eval the skill starts bills the account 10db picks, at the default cap or lower.
      ['POST', liveRuns, { previewHash: 'hash', accountId: mintId('Account') }],
      ['POST', liveRuns, { previewHash: 'hash', capUsd: 1.5 }],
      ['GET', `${project}/evals/quality/live/billing?account=${mintId('Account')}`],
      ['PATCH', project, { gateCommand: 'make gate' }],
      ['PATCH', project, { hazards: [], gateCommand: 'make gate' }],
      ['PATCH', project, { guestBrowserHosts: ['api.example.com'] }],
      ['PATCH', `/accounts/${mintId('Account')}`, { label: 'Work' }],
      ['POST', `/proposals/${mintId('Proposal')}/accept`, {}],
      ['POST', `/principles/${mintId('Principle')}/retire`, { reason: 'No longer true' }],
      ['POST', `${project}/evals/live/runs/${mintId('EvalLiveRun')}/stop`, {}],
    ];
    const refusal = JSON.stringify(AGENT_SKILL_REFUSAL);
    for (const [method, path, body] of refused) {
      const res = await send(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.text(), `${method} ${path}`).toBe(refusal);
    }
    expect(calls).toEqual({
      patchProject: 0,
      patchAccount: 0,
      acceptProposal: 0,
      retirePrinciple: 0,
      startEvalLive: 0,
    });

    await send('PATCH', project, { hazards: [] });
    expect(calls.patchProject).toBe(1);
    await send('POST', liveRuns, { previewHash: 'hash', capUsd: 1 });
    expect(calls.startEvalLive).toBe(1);

    // Every route the skill calls reaches its handler, whatever the handler then answers.
    for (const route of Object.keys(AGENT_SKILL_ALLOWED)) {
      const [method = '', pattern = ''] = route.split(' ');
      const path = pattern.replace(/:(\w+)/g, (_, name: string) => `${name}-1`);
      const res = await send(method, path, method === 'GET' ? undefined : {});
      expect(await res.text(), route).not.toBe(refusal);
    }
  });
});

describe('API', () => {
  describe("the dev UI's read-only token", () => {
    const DEV_TOKEN = 'dev-ui-token-for-tests';
    const devApp = (devUiToken: string | null) =>
      createApp({
        ...noSharing,
        startedAt,
        allowedOrigins: ['http://localhost:1420'],
        devUiOrigin: devUiToken === null ? null : 'http://localhost:1420',
        devUi: devUiToken === null ? null : { token: devUiToken, mayRead: devUiMayRead },
        token: TOKEN,
        services: stubServices(),
        upgradeWebSocket: noUpgrade,
        onUnexpectedError: () => undefined,
        mcp: () => Promise.resolve(new Response('mcp')),
      });
    const as = (token: string, method = 'GET') => ({
      method,
      headers: { Authorization: `Bearer ${token}` },
    });

    it('is handed to the app over its full token only, and exists only with a dev UI origin', async () => {
      const res = await devApp(DEV_TOKEN).request('/dev-ui/connection', auth);
      expect(DevUiConnectionDto.parse(await res.json())).toEqual({ token: DEV_TOKEN });
      expect((await devApp(null).request('/dev-ui/connection', auth)).status).toBe(404);
      expect((await devApp(null).request('/projects', as(DEV_TOKEN))).status).toBe(401);
    });
  });

  it('requires the UI token everywhere else', async () => {
    expect((await app().request('/projects')).status).toBe(401);
    expect(
      (await app().request('/projects', { headers: { Authorization: 'Bearer wrong' } })).status,
    ).toBe(401);
    expect((await app().request('/projects', auth)).status).toBe(200);
  });

  it('serves /builder/mcp to the UI token only', async () => {
    const post = (headers: Record<string, string>) =>
      app().request('/builder/mcp', { method: 'POST', headers });
    expect((await post({})).status).toBe(401);
    // A managed session's token is not the UI token.
    expect((await post({ Authorization: 'Bearer lane-session-token' })).status).toBe(401);
    const ok = await post(auth.headers);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('builder');
  });

  it('opens the event stream by a ticket only, never by the token', async () => {
    expect((await app().request('/events/stream')).status).toBe(401);
    expect((await app().request('/events/stream', auth)).status).toBe(401);
    expect((await app().request(`/events/stream?token=${TOKEN}`)).status).toBe(401);
    expect((await app().request('/events/stream?ticket=wrong')).status).toBe(401);
    expect((await app().request(`/projects?token=${TOKEN}`)).status).toBe(401);
  });

  it('refuses an event-stream upgrade from a foreign origin', async () => {
    const upgrade = { Upgrade: 'websocket', Connection: 'Upgrade' };
    const spendable = {
      ...noSharing.tickets,
      spend: () => ({ scope: 'full' as const, deviceId: null, listener: 'main' as const }),
    };
    const stream = () => app(stubServices(), undefined, null, spendable);
    const foreign = await stream().request('/events/stream?ticket=t', {
      headers: { ...upgrade, Origin: 'https://evil.example' },
    });
    expect(foreign.status).toBe(403);
    // The stubbed upgrader answers 426, so reaching it proves the allowed origin got through.
    const allowed = await stream().request('/events/stream?ticket=t', {
      headers: { ...upgrade, Origin: 'http://localhost:1420' },
    });
    expect(allowed.status).toBe(426);
  });

  it('keeps the CORS allow-list', async () => {
    const ok = await app().request('/health', { headers: { Origin: 'http://localhost:1420' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:1420');
    const no = await app().request('/health', { headers: { Origin: 'https://evil.example' } });
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('the task and batch lists', () => {
  const projectId = mintId('Project');
  const goalId = mintId('Goal');
  const taskId = mintId('Task');

  it('read what they reach from the query string and refuse one that names no task', async () => {
    const asked: unknown[] = [];
    const services = stubServices({
      listTaskWindow: (_project, reach) => {
        asked.push(reach);
        return [];
      },
      listBatchWindow: (_project, reach) => {
        asked.push(reach);
        return [];
      },
    });
    const query = `?goalId=${goalId}&taskIds=${taskId}&history=all`;
    for (const list of ['tasks', 'batches'])
      expect(
        (await app(services).request(`/projects/${projectId}/${list}${query}`, auth)).status,
      ).toBe(200);
    expect((await app(services).request(`/projects/${projectId}/tasks`, auth)).status).toBe(200);
    expect(asked).toEqual([
      { goalId, taskIds: [taskId], history: true },
      { goalId, taskIds: [taskId], history: true },
      {},
    ]);
    expect(
      (await app(services).request(`/projects/${projectId}/tasks?taskIds=not-a-task`, auth)).status,
    ).toBe(400);
  });
});

describe('shape routes', () => {
  const projectId = mintId('Project');
  const shapeId = mintId('Shape');

  it('needs the token', async () => {
    for (const [method, path] of [
      ['GET', `/projects/${projectId}/shapes`],
      ['GET', `/shapes/${shapeId}`],
      ['POST', `/shapes/${shapeId}/convert`],
      ['POST', `/shapes/${shapeId}/files`],
      ['PATCH', `/shapes/${shapeId}/proposals/${mintId('ShapeProposal')}`],
    ] as const)
      expect((await app().request(path, { method })).status).toBe(401);
  });
});

describe('knowledge routes', () => {
  const pid = mintId('Project');
  const pri = mintId('Principle');
  const prp = mintId('Proposal');

  it('needs the token', async () => {
    for (const [method, path] of [
      ['GET', `/projects/${pid}/knowledge`],
      ['POST', `/projects/${pid}/decisions`],
      ['GET', `/principles/${pri}/provenance`],
      ['POST', `/proposals/${prp}/accept`],
    ] as const)
      expect((await app().request(path, { method })).status).toBe(401);
  });
});

describe('judge routes', () => {
  describe('body size limit', () => {
    const adoptPath = `/projects/${mintId('Project')}/goals/adopt`;
    const oversize = 'x'.repeat(MAX_BODY_BYTES + 1);

    it('answers 401 before 413 for a request without the token', async () => {
      const res = await app().request(adoptPath, { method: 'POST', body: oversize });
      expect(res.status).toBe(401);
    });
  });
});
