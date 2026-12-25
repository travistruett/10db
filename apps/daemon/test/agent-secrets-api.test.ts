import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import {
  AccountKind,
  AGENT_SKILL_TOKEN_FILE,
  ANSWERER_HEADER,
  Answerer,
  AppCommandIntent,
  ChatDto,
  CONFIRM_HEADER,
  ConfirmFirstDto,
  DevicePlatform,
  Effort,
  ExportResultDto,
  GuestAdapter,
  type HookReview,
  InboxItemId,
  mintId,
  PassOpenedDto,
  ProjectDto,
  ReviewInstallId,
  ReviewLabel,
  TaskDto,
  TaskPreviewOpenDto,
} from '@10db/contracts';
import {
  getProject,
  insertAccount,
  insertBatch,
  insertDevice,
  insertReviewLink,
  insertWorkstream,
  setAppSetting,
  upsertPushSubscription,
} from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ACTIONS, Who } from '../src/api/actions';
import type { RunningDaemon } from '../src/daemon';
import type { Keychain } from '../src/environment';
import { createInboxService, requestHookApproval } from '../src/inbox';
import { silentLogger } from '../src/log';
import { approveHooks, keepHooksOff } from '../src/permissions';
import { createCommandRecorder } from '../src/pictures';
import { FakeAdapter } from '../src/sessions';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, isolatedGitEnv, tempDir, type TempDir } from './fixtures';

// No answer an agent can get holds a secret or a sign-in link. A daemon is seeded with a marked value in each
// place 10db keeps one, and every open read is asked with the agents' token.

/** Long and mixed, as a real key is; `place` says which seed showed. */
const secret = (place: string): string => `m4rkedsecret-${place}-0a1b2c3d4e5f6a7b8c9d`;
const MARK = /m4rkedsecret-\w+/g;
/** The name a review link's address is served under, the one part of it a row keeps apart. */
const LABEL = ReviewLabel.parse('markedlabelmarkedlabelmark');

let data: TempDir;
let home: TempDir;
let repo: TempDir;
let daemon: RunningDaemon;
let agentToken: string;
/** Each path parameter's value, by its name; `:id` by the path before it. */
let params: Readonly<Record<string, string>>;
/** The query of each read that takes one. */
let queries: Readonly<Record<string, string>>;
/** The card that asks about a hook of the repo's. */
let hookCard: InboxItemId;

/** Every item holds a mark of its own, so an answer that reads one names it. */
const keychain: Keychain = {
  service: 'test',
  read: (account) => secret(account.replace(/\W/g, '_')),
  readAsync: (account) => Promise.resolve(secret(account.replace(/\W/g, '_'))),
  write: () => undefined,
  remove: () => undefined,
  items: () => Promise.resolve([]),
};

function keep(root: string, path: string, content: unknown): void {
  const at = join(root, path);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, typeof content === 'string' ? content : JSON.stringify(content));
}

/** An MCP server as Claude Code's files declare one, a key in each place it takes one. */
const mcpServer = (place: string) => ({
  command: 'npx',
  args: ['tool', '--key', secret(`${place}_args`)],
  env: { TOOL_KEY: secret(`${place}_env`) },
});

/** A hook of the repo's that calls an address, a key in each place it takes one. */
const httpHook = (place: string): HookReview => ({
  hash: createHash('sha256').update(place).digest('hex'),
  event: 'PostToolUse',
  matcher: 'Bash',
  type: 'http',
  shown: JSON.stringify({
    headers: { Authorization: `Bearer ${secret(`${place}_header`)}` },
    type: 'http',
    url: `https://me:${secret(`${place}_user`)}@hooks.example/done?key=${secret(`${place}_query`)}#${secret(`${place}_fragment`)}`,
  }),
  owned: false,
});
const APPROVED_HOOK = httpHook('approved_hook');
const KEPT_OFF_HOOK = httpHook('kept_off_hook');

const call = (headers: Record<string, string>, method: string, path: string, body?: unknown) =>
  fetch(`${daemon.url}${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function asBuilder(method: string, path: string, body?: unknown): Promise<unknown> {
  const headers = {
    Authorization: `Bearer ${daemon.token}`,
    [ANSWERER_HEADER]: Answerer.Builder,
  };
  const res = await call(headers, method, path, body);
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${String(res.status)} ${text}`);
  return text === '' ? null : JSON.parse(text);
}

beforeAll(async () => {
  data = tempDir('agent secrets');
  home = tempDir('home');
  repo = createTempRepo();
  keep(home.path, '.claude.json', { mcpServers: { homeTool: mcpServer('home_mcp') } });
  keep(home.path, '.claude/settings.json', { env: { HOME_KEY: secret('home_settings') } });
  keep(home.path, '.claude/.credentials.json', {
    claudeAiOauth: { accessToken: secret('claude_token') },
    mcpOAuth: { 'linear|1': { serverName: 'linear', accessToken: secret('mcp_token') } },
  });
  keep(home.path, '.codex/auth.json', { OPENAI_API_KEY: secret('codex_token') });
  keep(
    home.path,
    '.codex/config.toml',
    `[mcp_servers.codexTool]\ncommand = "npx"\nargs = ["--key", "${secret('codex_mcp_args')}"]\n[mcp_servers.codexTool.env]\nKEY = "${secret('codex_mcp_env')}"\n`,
  );
  keep(repo.path, '.mcp.json', { mcpServers: { repoTool: mcpServer('repo_mcp') } });
  keep(repo.path, '.claude/settings.json', { env: { REPO_KEY: secret('repo_settings') } });
  keep(repo.path, '.env', `APP_KEY=${secret('dotenv')}\n`);
  keep(repo.path, 'src/page.tsx', 'export {};\n');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo.path, ...args], { env: isolatedGitEnv(), stdio: 'pipe' });
  git('add', '.mcp.json', '.claude/settings.json', 'src/page.tsx');
  git('commit', '-q', '-m', 'the app');
  git('remote', 'add', 'origin', `https://x:${secret('git_remote')}@example.invalid/demo.git`);

  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    builderHome: home.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'error',
    caffeinate: () => null,
    watch: false,
    caps: { global: 0 },
    keychain,
    aaKey: () => secret('aa_key'),
    reviewRoad: { doorDir: join(data.path, 'door') },
    fetch: () => Promise.reject(new Error('no network in this test')),
  });
  agentToken = readFileSync(join(data.path, AGENT_SKILL_TOKEN_FILE), 'utf8');

  const project = ProjectDto.parse(
    await asBuilder('POST', '/projects', {
      name: 'demo',
      repoPath: repo.path,
      gateCommand: 'true',
      areas: [{ name: 'page', globs: ['src/**'], role: 'page', route: '/' }],
    }),
  );
  const task = TaskDto.parse(
    await asBuilder('POST', `/projects/${project.id}/tasks`, {
      title: 'Alpha',
      acceptanceCriteria: ['it exists'],
      areas: ['page'],
    }),
  );
  // The card that asks the builder about the repo's server shows its whole config.
  await asBuilder('POST', `/projects/${project.id}/mcp-servers/review`);
  const [card] = z
    .array(z.object({ id: InboxItemId }))
    .parse(await asBuilder('GET', '/inbox?state=OPEN'));
  if (card === undefined) throw new Error('no card for the repo server');
  daemon.state.write((ctx) => {
    approveHooks(ctx, project.id, [APPROVED_HOOK]);
    keepHooksOff(ctx, project.id, [KEPT_OFF_HOOK]);
  });
  const inbox = createInboxService({ state: daemon.state, onParkedAnswer: () => undefined });
  hookCard = requestHookApproval(inbox, project.id, [httpHook('waiting_hook')], []).id;
  const { pass } = PassOpenedDto.parse(
    await asBuilder('POST', `/projects/${project.id}/passes`, {
      name: 'Polish',
      taskIds: [task.id],
    }),
  );
  const chat = ChatDto.parse(
    await asBuilder('POST', '/chats', { projectId: project.id, model: null, tabPosition: 0 }),
  );
  await asBuilder('PATCH', `/projects/${project.id}`, {
    devLoginCommand: './dev-login',
    claudeHarnessSettings: JSON.stringify({ env: { KEY: secret('project_settings') } }),
  });

  const seeded = daemon.state.write((ctx) => {
    const account = insertAccount(
      ctx,
      { kind: AccountKind.AnthropicApiKey, label: 'Key', payer: 'me', monthlyCapUsd: 50 },
      { configDirFor: (id) => join(data.path, 'accounts', id) },
    );
    const deviceId = mintId('Device');
    insertDevice(ctx, deviceId, {
      label: 'Phone',
      platform: DevicePlatform.Ios,
      tokenHash: secret('device_hash'),
    });
    upsertPushSubscription(ctx, deviceId, {
      endpoint: `https://push.example/${secret('push_endpoint')}`,
      p256dh: secret('push_key'),
      auth: secret('push_auth'),
    });
    const { link } = insertReviewLink(ctx, {
      projectId: project.id,
      passId: pass.id,
      taskId: task.id,
      route: '/',
      name: 'Sam',
      stakeholderId: null,
      label: LABEL,
      hostname: `${LABEL}.review.example`,
      secretHash: secret('link_hash'),
      url: `https://${LABEL}.review.example/#${secret('link_url')}`,
      passwordSet: false,
      commands: { browserHosts: [] },
      adapter: GuestAdapter.parse({}),
      expiresAt: '2027-12-05T00:00:00.000Z',
    });
    setAppSetting(ctx, 'review.address', 'https://router.example');
    setAppSetting(ctx, 'review.install', ReviewInstallId.parse('abcdefgh'));
    setAppSetting(ctx, 'review.domain', 'review.example');
    setAppSetting(ctx, 'review.tunnelHostname', 'tunnel.example');
    setAppSetting(ctx, 'slack.workspaces', [{ teamId: 'T1', teamName: 'Team', botName: '10db' }]);
    const connection = '00000000-0000-4000-8000-000000000001';
    setAppSetting(ctx, 'linear.reads', {
      revision: 1,
      connections: [
        {
          id: connection,
          account: `linear-read:${connection}`,
          workspaceId: 'w1',
          workspaceName: secret('linear_workspace'),
          viewerId: 'v1',
          viewerName: secret('linear_person'),
        },
      ],
      projects: { [project.id]: connection },
      pendingDeletion: [],
    });
    return { account, deviceId, link };
  });
  // What a sign-in command printed, kept as a run of it is.
  const signedIn = `open http://127.0.0.1:3000/login?token=${secret('login_url')}\n${secret('login_output')}\n`;
  for (const intent of [AppCommandIntent.SignIn, AppCommandIntent.Start])
    createCommandRecorder(daemon.state, silentLogger)(project.id, intent, './dev-login', {
      ok: true,
      where: 'copy',
      problem: null,
      output: signedIn,
      appUrl: getProject(daemon.state.db, project.id).appUrl,
    });

  params = {
    projectId: project.id,
    taskId: task.id,
    passId: pass.id,
    chatId: chat.id,
    conversationId: chat.conversationId,
    accountId: seeded.account.id,
    deviceId: seeded.deviceId,
    '/review-links/:id': seeded.link.id,
    '/inbox/:id': card.id,
    name: 'apps.open-project-app',
  };
  queries = {
    'GET /passes': 'live=true',
    'GET /chats': 'open=1',
    'GET /chats/recent': `projectId=${project.id}`,
    'GET /chats/search': 'q=a',
    'GET /inbox/page': 'state=open',
  };
});
afterAll(async () => {
  await daemon.stop();
  for (const dir of [data, home, repo]) dir.cleanup();
});

/** The reads whose place holds a mark, so each has to have answered. */
const SEEDED = [
  'GET /projects',
  'GET /accounts',
  'GET /settings/trust',
  'GET /projects/:projectId/trust',
  'GET /projects/:projectId/repo-mcp-servers',
  'GET /projects/:projectId/commands',
  'GET /inbox',
  'GET /inbox/page',
  'GET /inbox/:id/context',
  'GET /review-router',
  'GET /review-links',
  'GET /review-links/:id',
  'GET /projects/:projectId/integrations/linear/reads',
  'GET /events',
  'GET /activity/page',
] as const satisfies readonly (keyof typeof ACTIONS)[];

describe('what an agent is shown', () => {
  it('never holds a secret or a sign-in link, on any read it may make', async () => {
    const agent = { Authorization: `Bearer ${agentToken}` };
    const shown: string[] = [];
    const answered = new Set<string>();
    for (const [route, { who }] of Object.entries(ACTIONS)) {
      const [method, pattern = ''] = route.split(' ');
      if (method !== 'GET' || (who !== Who.Agent && who !== Who.Partly)) continue;
      // A stream never ends, and sends the rows that `/events` lists.
      if (pattern === '/events/stream') continue;
      const path = pattern.replace(
        /:(\w+)/g,
        (whole, name: string, at: number) =>
          params[name] ?? params[pattern.slice(0, at) + whole] ?? 'none',
      );
      const res = await call(agent, 'GET', `${path}?${queries[route] ?? ''}`);
      const text = await res.text();
      if (res.ok) answered.add(route);
      for (const mark of new Set([...text.matchAll(MARK)].map((m) => m[0])))
        shown.push(`${route}: ${mark}`);
      if (text.includes(LABEL)) shown.push(`${route}: the review link's name`);
    }
    expect(SEEDED.filter((route) => !answered.has(route))).toEqual([]);
    expect(shown).toEqual([]);
  });

  // The file is the same whoever asks for it, and it may be put anywhere.
  it('never holds one in an export, which an agent writes only outside every checkout', async () => {
    const agent = { Authorization: `Bearer ${agentToken}` };
    const out = tempDir('export');
    try {
      for (const [dir, why] of [
        [repo.path, 'a registered checkout'],
        [join(repo.path, 'src'), 'a registered checkout'],
        [data.path, "10db's data dir"],
      ] as const) {
        const kept = await call(agent, 'POST', '/settings/export', { dir });
        expect([kept.status, await kept.text()]).toEqual([400, expect.stringContaining(why)]);
      }
      const { file } = ExportResultDto.parse(
        await (await call(agent, 'POST', '/settings/export', { dir: out.path })).json(),
      );
      const held = new Set(
        [...readFileSync(file).toString('latin1').matchAll(MARK)].map((m) => m[0]),
      );
      // Names, not secrets: the key they go with is in the Keychain, which no file carries.
      const names = ['m4rkedsecret-linear_workspace', 'm4rkedsecret-linear_person'];
      expect([...held].filter((mark) => !names.includes(mark))).toEqual([]);
    } finally {
      out.cleanup();
    }
  });

  // Last, since it takes away what the others read.
  it('never holds one in what an action answers', async () => {
    const project = `/projects/${params['projectId'] ?? ''}`;
    const agent = { Authorization: `Bearer ${agentToken}` };
    const answers: string[] = [];
    const answered = async (method: string, path: string, body?: unknown, code?: string) => {
      const res = await call(
        code === undefined ? agent : { ...agent, [CONFIRM_HEADER]: code },
        method,
        path,
        body,
      );
      const text = await res.text();
      answers.push(`${method} ${path}: ${String(res.status)} ${text}`);
      return { status: res.status, text };
    };
    expect((await answered('GET', `/inbox/${hookCard}/compose`)).status).toBe(200);
    expect(
      (await answered('DELETE', `${project}/kept-off-hooks/${KEPT_OFF_HOOK.hash}`)).status,
    ).toBe(200);
    const revoke = ['DELETE', `${project}/hook-approvals/${APPROVED_HOOK.hash}`] as const;
    const asked = await answered(...revoke);
    expect(asked.status, asked.text).toBe(409);
    // What goes still says which hook it is.
    expect(asked.text).toContain('https://hooks.example/done');
    const { code } = ConfirmFirstDto.parse(JSON.parse(asked.text));
    expect((await answered(...revoke, undefined, code)).status).toBe(200);

    // The start command names a server that already runs, so nothing is left behind it.
    const app = createServer((_, response) => response.end('ok'));
    await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
    const { port } = z.object({ port: z.number() }).parse(app.address());
    await asBuilder('PATCH', project, {
      appUrl: `http://localhost:${String(port)}`,
      copiesRunApp: true,
      sandboxLoopback: true,
      appStartCommand: `echo http://127.0.0.1:${String(port)}`,
      devLoginCommand: `echo "$TENDB_APP_URL/login?token=${secret('app_login')}"`,
    });
    // A task with a run of its own: one on a pass has the pass's app.
    const beta = TaskDto.parse(
      await asBuilder('POST', `${project}/tasks`, {
        title: 'Beta',
        acceptanceCriteria: ['it exists'],
        areas: ['page'],
      }),
    );
    daemon.state.write((ctx) => {
      const { projectId } = beta;
      const batch = insertBatch(ctx, { projectId, title: 'Beta', baseBranch: 'main' });
      const first = { model: 'sonnet', effort: Effort.Medium };
      insertWorkstream(ctx, beta.id, { batchId: batch.id, first });
    });
    for (const path of [`${project}/app`, `/tasks/${beta.id}/preview`]) {
      // The builder is given the sign-in link, so an agent's plain address is the trim's work.
      const mine = JSON.stringify(await asBuilder('POST', path, { how: 'browser' }));
      expect(mine).toContain('/login?token=m4rkedsecret-app_login');
      const opened = await answered('POST', path, { how: 'browser' });
      expect(TaskPreviewOpenDto.parse(JSON.parse(opened.text))).toMatchObject({
        ok: true,
        signedIn: false,
        url: `http://127.0.0.1:${String(port)}/`,
      });
    }
    app.close();
    expect(answers.filter((answer) => answer.includes('m4rkedsecret'))).toEqual([]);
  });
});
