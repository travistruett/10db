import {
  ANSWERER_HEADER,
  Answerer,
  CopyId,
  SKILL_VERSION_HEADER,
  DevUiConnectionDto,
  mintId,
  NONE_ANSWERED_BY_AGENTS,
} from '@10db/contracts';
import { inspect } from 'node:util';
import { defineWebSocketHelper } from 'hono/ws';
import { describe, expect, it } from 'vitest';
import { devUiMayRead } from '../screens';
import { ACTIONS, agentRefusal, Who } from './actions';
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
const BUILDER = { ...auth.headers, [ANSWERER_HEADER]: Answerer.Builder };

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
        return { delegation: null, answeredByAgents: NONE_ANSWERED_BY_AGENTS };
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

  /** Every credential that isn't the builder's own call: an agent's token whatever it says, and the window's bare. */
  const NOT_THE_BUILDER: readonly Record<string, string>[] = [
    { Authorization: `Bearer ${SKILL_TOKEN}` },
    { Authorization: `Bearer ${SKILL_TOKEN}`, [ANSWERER_HEADER]: Answerer.Builder },
    auth.headers,
    { ...auth.headers, [ANSWERER_HEADER]: Answerer.Agent },
  ];

  it('refuses an agent a route if and only if the table of actions says so', async () => {
    const api = app();
    const answer = async (route: string, headers: Record<string, string>) => {
      const [method = '', pattern = ''] = route.split(' ');
      const res = await api.request(
        pattern.replace(/:(\w+)/g, (_, name: string) => `${name}-1`),
        {
          method,
          headers: { ...headers, 'Content-Type': 'application/json' },
          ...(method === 'GET' ? {} : { body: '{}' }),
        },
      );
      return { status: res.status, text: await res.text() };
    };
    const wrong: string[] = [];
    for (const [route, { who }] of Object.entries(ACTIONS)) {
      // Another credential's routes: the served app and a device's pairing take none, the stream a ticket.
      if (/^\w+ (\/app(\/\*)?|\/devices\/pair|\/events\/stream)$/.test(route)) continue;
      const refusal = JSON.stringify(agentRefusal(route));
      const open = who === Who.Agent || who === Who.Partly;
      for (const headers of NOT_THE_BUILDER) {
        const { status, text } = await answer(route, headers);
        // One that asks first isn't refused, and doesn't run either.
        const wrongly =
          who === Who.AskFirst
            ? status < 400 || status === 401 || status === 403
            : // The credential's own check may refuse it first, with a 401.
              open
              ? status === 403 || status === 401
              : status !== 401 && text !== refusal;
        if (wrongly) wrong.push(`${route} (${who}) -> ${String(status)} ${text}`);
      }
      if (refusal !== 'null' && (await answer(route, BUILDER)).text === refusal)
        wrong.push(`${route}, the builder`);
    }
    expect(wrong).toEqual([]);
  });

  it('answers an agent that opens an app with its plain address, and the builder with the sign-in link', async () => {
    const link = 'http://me:pass@127.0.0.1:4100/login?token=s3cret#t';
    const opened = {
      ok: true,
      url: link,
      signedIn: true,
      copyId: CopyId.parse('0a1b2c3d4e5f'),
      signedOutBecause: null,
      route: '/settings',
    } as const;
    const api = app(
      stubServices({
        openProjectApp: () => Promise.resolve(opened),
        openTaskPreview: () => Promise.resolve(opened),
      }),
    );
    for (const path of [`/projects/${mintId('Project')}/app`, `/tasks/${mintId('Task')}/preview`]) {
      const answer = async (headers: Record<string, string>): Promise<unknown> =>
        (await api.request(path, { method: 'POST', headers })).json();
      for (const headers of NOT_THE_BUILDER)
        expect(await answer(headers), path).toEqual({
          ...opened,
          url: 'http://127.0.0.1:4100/',
          signedIn: false,
        });
      expect(await answer(BUILDER), path).toEqual(opened);
    }
  });

  it('keeps the account and the cap of a live eval for the builder', async () => {
    let started = 0;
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
        started += 1;
        throw new Error('reached startEvalLive');
      },
    });
    const api = app(services);
    const send = (method: string, path: string, headers: Record<string, string>, body?: object) =>
      api.request(path, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const project = `/projects/${mintId('Project')}`;
    const liveRuns = `${project}/evals/quality/live/runs`;
    const refused: [string, string, object?][] = [
      ['POST', liveRuns, { previewHash: 'hash', accountId: mintId('Account') }],
      ['POST', liveRuns, { previewHash: 'hash', capUsd: 1.5 }],
      ['GET', `${project}/evals/quality/live/billing?account=${mintId('Account')}`],
    ];
    for (const headers of NOT_THE_BUILDER)
      for (const [method, path, body] of refused)
        expect((await send(method, path, headers, body)).status, `${method} ${path}`).toBe(403);
    expect(started).toBe(0);

    const agent = { Authorization: `Bearer ${SKILL_TOKEN}` };
    await send('POST', liveRuns, agent, { previewHash: 'hash', capUsd: 1 });
    await send('POST', liveRuns, BUILDER, { previewHash: 'hash', capUsd: 1.5 });
    expect(started).toBe(2);
  });
});

describe("an answer whose secrets couldn't be taken out for an agent", () => {
  it('is never sent, and says that the action may have run', async () => {
    const logged: unknown[] = [];
    const services = stubServices({
      openTaskPreview: () =>
        Promise.resolve({
          ok: true,
          url: 'no address?token=m4rkedsecret',
          signedIn: true,
          copyId: CopyId.parse('0a1b2c3d4e5f'),
          signedOutBecause: null,
          route: '/',
        }),
    });
    const res = await app(services, (error) => logged.push(error)).request(
      `/tasks/${mintId('Task')}/preview`,
      { method: 'POST', headers: { Authorization: `Bearer ${SKILL_TOKEN}` } },
    );
    const said = await res.text();
    expect([res.status, said]).toEqual([500, expect.stringContaining('may have run')]);
    expect(logged).toHaveLength(1);
    expect(said + inspect(logged, { depth: null })).not.toContain('m4rkedsecret');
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
      const res = await devApp(DEV_TOKEN).request('/dev-ui/connection', { headers: BUILDER });
      expect(DevUiConnectionDto.parse(await res.json())).toEqual({ token: DEV_TOKEN });
      expect((await devApp(null).request('/dev-ui/connection', { headers: BUILDER })).status).toBe(
        404,
      );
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

  it("serves /builder/mcp to the UI token and the agents', and to no session", async () => {
    const post = (headers: Record<string, string>) =>
      app().request('/builder/mcp', { method: 'POST', headers });
    expect((await post({})).status).toBe(401);
    // A managed session's token is neither.
    expect((await post({ Authorization: 'Bearer lane-session-token' })).status).toBe(401);
    for (const headers of [auth.headers, { Authorization: `Bearer ${SKILL_TOKEN}` }]) {
      const ok = await post(headers);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe('builder');
    }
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
