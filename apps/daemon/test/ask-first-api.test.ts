import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AccountKind,
  AGENT_SKILL_TOKEN_FILE,
  ANSWERER_HEADER,
  Answerer,
  BoardColumnDto,
  ChatDto,
  CONFIRM_HEADER,
  ConfirmFirstDto,
  EvalManifestResult,
  EventType,
  GuestAdapter,
  HookHash,
  KindDto,
  LimitName,
  PassOpenedDto,
  ProjectDto,
  ResearchTopicDto,
  ReviewLabel,
  ShapeFileDto,
  TaskAttachmentDto,
  TaskDto,
  type TaskId,
  TaskKindSource,
} from '@10db/contracts';
import {
  getPass,
  getTaskKeptWork,
  insertAccount,
  insertGoal,
  insertReviewLink,
  insertTrustGrant,
  listEventsAfter,
  setTaskKeptWork,
} from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTIONS, type AskFirstRoute, Who } from '../src/api/actions';
import { systemClock } from '../src/clock';
import type { RunningDaemon } from '../src/daemon';
import { keptRef } from '../src/pass';
import { approveHooks } from '../src/permissions';
import { FakeAdapter } from '../src/sessions';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, isolatedGitEnv, tempDir, waitFor, type TempDir } from './fixtures';

// An action that asks first does nothing on an agent's first call: it says what would go and gives a code, and
// the same call with the code does it once. The builder's own call runs at once.

let data: TempDir;
let repo: TempDir;
let daemon: RunningDaemon;
let agentToken: string;
let project: ProjectDto;
/** How far the daemon's clock is ahead of the Mac's. */
let ahead = 0;

const git = (...args: string[]): string =>
  execFileSync('git', ['-C', repo.path, ...args], {
    env: isolatedGitEnv(),
    encoding: 'utf8',
  }).trim();

async function send(
  headers: Record<string, string>,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const raw = body instanceof Uint8Array;
  const res = await fetch(`${daemon.url}${path}`, {
    method,
    headers: { ...headers, ...(raw ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, json: text === '' ? null : JSON.parse(text) };
}
const asAgent = (method: string, path: string, body?: unknown, code?: string) =>
  send(
    {
      Authorization: `Bearer ${agentToken}`,
      ...(code === undefined ? {} : { [CONFIRM_HEADER]: code }),
    },
    method,
    path,
    body,
  );
async function asBuilder(method: string, path: string, body?: unknown): Promise<unknown> {
  const builder = { Authorization: `Bearer ${daemon.token}`, [ANSWERER_HEADER]: Answerer.Builder };
  const { status, json } = await send(builder, method, path, body);
  if (status >= 300)
    throw new Error(`${method} ${path}: ${String(status)} ${JSON.stringify(json)}`);
  return json;
}

/** The 409 of a call that asks first. */
async function asked(method: string, path: string, body?: unknown, code?: string) {
  const { status, json } = await asAgent(method, path, body, code);
  expect(status, JSON.stringify(json)).toBe(409);
  return ConfirmFirstDto.parse(json);
}

const newTask = async (title: string, area = 'home'): Promise<TaskDto> =>
  TaskDto.parse(
    await asBuilder('POST', `/projects/${project.id}/tasks`, {
      title,
      acceptanceCriteria: ['it exists'],
      areas: [area],
    }),
  );

/** Keeps work for the task as a take-out does: a commit off main at the task's own ref, `files` files changed. */
function keepWork(taskId: TaskId, files: number): string {
  const base = git('rev-parse', 'main');
  git('checkout', '-q', '--detach', base);
  for (let n = 0; n < files; n += 1)
    writeFileSync(join(repo.path, `kept-${String(n)}.txt`), taskId);
  git('add', ...Array.from({ length: files }, (_, n) => `kept-${String(n)}.txt`));
  git('commit', '-q', '-m', 'kept');
  const sha = git('rev-parse', 'HEAD');
  git('update-ref', keptRef(taskId), sha);
  git('checkout', '-q', 'main');
  daemon.state.write((ctx) => {
    setTaskKeptWork(ctx, taskId, { keptSha: sha, keptBaseSha: base, claims: [] });
  });
  return sha;
}

beforeAll(async () => {
  data = tempDir('ask first');
  repo = createTempRepo();
  mkdirSync(join(repo.path, 'home'));
  writeFileSync(join(repo.path, 'home/page.tsx'), 'export {};\n');
  git('add', 'home/page.tsx');
  git('commit', '-q', '-m', 'the page');
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'error',
    caffeinate: () => null,
    watch: false,
    caps: { global: 0 },
    clock: { ...systemClock, now: () => new Date(Date.now() + ahead) },
    reviewRoad: { doorDir: join(data.path, 'door') },
    fetch: () => Promise.reject(new Error('no network in this test')),
  });
  agentToken = readFileSync(join(data.path, AGENT_SKILL_TOKEN_FILE), 'utf8');
  project = ProjectDto.parse(
    await asBuilder('POST', '/projects', {
      name: 'demo',
      repoPath: repo.path,
      gateCommand: 'true',
      areas: [{ name: 'home', globs: ['home/**'], role: 'page', route: '/' }],
    }),
  );
});
afterAll(async () => {
  await daemon.stop();
  for (const dir of [data, repo]) dir.cleanup();
});

describe('an action that asks first', () => {
  it('runs once with its own code, for ten minutes, while what would go is unchanged', async () => {
    const [task, other] = [await newTask('Alpha'), await newTask('Beta')];
    const path = `/tasks/${task.id}/kept-work`;
    const kept = (id: TaskId) => getTaskKeptWork(daemon.state.db, id)?.keptSha ?? null;
    const first = keepWork(task.id, 1);
    keepWork(other.id, 1);

    const { goes, code } = await asked('DELETE', path);
    expect(goes).toEqual([
      `The work kept for "Alpha", at ${first.slice(0, 7)}`,
      "1 commit that isn't on main",
      '1 changed file',
    ]);
    // A command line would take a dash and a letter for an option.
    expect(code).toMatch(/^[a-z2-9]{16}$/);
    expect(kept(task.id)).toBe(first);
    expect(git('rev-parse', keptRef(task.id))).toBe(first);

    // A code never made, or another call's: as if there were none, and the code stays good for its own.
    for (const [askedPath, used] of [
      [path, 'nevermade2222222'],
      [`${path}?x=1`, code],
      [`/tasks/${other.id}/kept-work`, code],
    ] as const)
      expect((await asked('DELETE', askedPath, undefined, used)).code).not.toBe(code);

    // What would go has changed: the list says it now, and the first code is spent.
    const second = keepWork(task.id, 2);
    const changed = await asked('DELETE', path, undefined, code);
    expect(changed.goes).toContain('2 changed files');
    keepWork(task.id, 1);
    git('update-ref', keptRef(task.id), first);
    daemon.state.write((ctx) => {
      setTaskKeptWork(ctx, task.id, {
        keptSha: first,
        keptBaseSha: git('rev-parse', 'main'),
        claims: [],
      });
    });
    const again = await asked('DELETE', path, undefined, code);
    expect(again.goes).toEqual(goes);
    expect(second).not.toBe(first);

    // Ten minutes, and no longer.
    ahead += 10 * 60_000 + 1000;
    const late = await asked('DELETE', path, undefined, again.code);
    expect(kept(task.id)).toBe(first);
    ahead += 9 * 60_000;
    expect((await asAgent('DELETE', path, undefined, late.code)).status).toBe(204);
    expect(kept(task.id)).toBeNull();

    // Once: work kept again needs a code of its own, though it is the same work.
    git('update-ref', keptRef(task.id), first);
    daemon.state.write((ctx) => {
      setTaskKeptWork(ctx, task.id, {
        keptSha: first,
        keptBaseSha: git('rev-parse', 'main'),
        claims: [],
      });
    });
    await asked('DELETE', path, undefined, late.code);
    expect(kept(task.id)).toBe(first);

    // The builder is asked nothing.
    await asBuilder('DELETE', path);
    expect(kept(task.id)).toBeNull();
  });

  it('binds a code to the body, whatever the order of its keys', async () => {
    const columns: BoardColumnDto[] = [];
    for (const name of ['Review', 'Later', 'Someday'])
      columns.push(
        BoardColumnDto.parse(
          await asBuilder('POST', `/projects/${project.id}/board-columns`, { name }),
        ),
      );
    const [review, later, someday] = columns;
    if (!review || !later || !someday) throw new Error('no columns');
    const path = `/board-columns/${review.id}/delete`;
    const { code } = await asked('POST', path, { moveTasksTo: later.id });
    await asked('POST', path, { moveTasksTo: someday.id }, code);
    expect((await asAgent('POST', path, { moveTasksTo: later.id }, code)).status).toBe(200);
    // A body the route would refuse is refused, not asked about.
    expect((await asAgent('POST', `/board-columns/${later.id}/delete`, {})).status).toBe(400);
  });

  it('names what would go for each of the actions, and changes nothing', async () => {
    const { db } = daemon.state;
    const task = await newTask('Page');
    const { pass } = PassOpenedDto.parse(
      await asBuilder('POST', `/projects/${project.id}/passes`, {
        name: 'Polish',
        taskIds: [task.id],
      }),
    );
    await waitFor(() => getPass(db, pass.id).copy.state === 'ready');
    const copy = getPass(db, pass.id).copy.folder;
    if (copy === null) throw new Error('no copy');
    writeFileSync(join(copy, 'home/page.tsx'), 'export const page = 1;\n');

    const holder = await newTask('Holder');
    const kept = keepWork(holder.id, 1);
    const bytes = new TextEncoder().encode('Some notes\n');
    const attachment = TaskAttachmentDto.parse(
      await asBuilder('POST', `/tasks/${holder.id}/attachments?name=notes.md`, bytes),
    );
    const chat = ChatDto.parse(
      await asBuilder('POST', '/chats', { projectId: project.id, model: null, tabPosition: 0 }),
    );
    const file = ShapeFileDto.pick({ id: true }).parse(
      await asBuilder('POST', `/chats/${chat.id}/files?name=notes.md`, bytes),
    );
    const kind = KindDto.parse(await asBuilder('POST', '/kinds', { key: 'spike', label: 'Spike' }));
    const column = BoardColumnDto.parse(
      await asBuilder('POST', `/projects/${project.id}/board-columns`, { name: 'Waiting' }),
    );
    await asBuilder('PATCH', `/tasks/${holder.id}`, {
      kinds: [{ key: kind.key, source: TaskKindSource.Builder }],
    });
    await asBuilder('POST', `/tasks/${holder.id}/move`, {
      to: column.id,
      after: null,
      before: null,
    });
    const topic = ResearchTopicDto.parse(
      await asBuilder('POST', '/radar/topics/draft', { projects: { ids: [project.id] } }),
    );
    await asBuilder('PATCH', `/radar/topics/${topic.id}`, { name: 'Bundlers' });
    await asBuilder('POST', `/projects/${project.id}/network-hosts`, {
      host: 'registry.example.com',
    });
    const suites = EvalManifestResult.parse(
      await asBuilder('PUT', `/projects/${project.id}/evals/manifest`, {
        suites: [{ key: 'answers', label: 'Answers', liveCommand: 'make live', live: {} }],
        gaps: [],
      }),
    );
    expect(suites.ok).toBe(true);
    const hash = HookHash.parse('a'.repeat(64));
    const { account, grant, goal, link } = daemon.state.write((ctx) => {
      approveHooks(ctx, project.id, [
        {
          hash,
          event: 'Stop',
          matcher: '',
          type: 'command',
          shown: '{"command":"make done"}',
          owned: false,
        },
      ]);
      return {
        account: insertAccount(
          ctx,
          { kind: AccountKind.AnthropicApiKey, label: 'Spare', payer: 'me', monthlyCapUsd: 50 },
          { configDirFor: (id) => join(data.path, 'accounts', id) },
        ),
        grant: insertTrustGrant(ctx, {
          projectId: project.id,
          limit: LimitName.SendsDataOut,
          target: 'curl to https://api.example.com',
          sourceInboxId: null,
        }),
        goal: insertGoal(ctx, project.id, {
          brief: {
            title: 'Rework',
            objective: 'Rework the page.',
            tasks: [{ key: 'one', title: 'Rework home', areas: ['home'] }],
          },
        }).goal,
        link: insertReviewLink(ctx, {
          projectId: project.id,
          passId: pass.id,
          taskId: task.id,
          route: '/',
          name: 'Sam',
          stakeholderId: null,
          label: ReviewLabel.parse('askfirstaskfirstaskfirst22'),
          hostname: 'askfirst.review.example',
          secretHash: 'hash',
          url: 'https://askfirst.review.example/#hash',
          passwordSet: false,
          commands: { browserHosts: [] },
          adapter: GuestAdapter.parse({}),
          expiresAt: '2099-12-05T00:00:00.000Z',
        }).link,
      };
    });

    const inProject = `/projects/${project.id}`;
    const linked = 'The review link of "Page" for Sam';
    const sweep = { kind: 'cheapest', models: ['fast', 'slow'], previewHash: 'hash' };
    const calls: Readonly<
      Record<AskFirstRoute, { path: string; body?: unknown; goes: readonly string[] }>
    > = {
      'POST /accounts/:accountId/archive': {
        path: `/accounts/${account.id}/archive`,
        goes: ['The account "Spare"', "Its key in this Mac's Keychain", 'No project uses it'],
      },
      'DELETE /kinds/:kindId': {
        path: `/kinds/${kind.id}`,
        goes: ['The kind "Spike"', '1 task of this kind'],
      },
      'DELETE /radar/topics/:id': {
        path: `/radar/topics/${topic.id}`,
        goes: ['The Radar topic "Bundlers"', 'No reports', 'No findings'],
      },
      'POST /board-columns/:columnId/delete': {
        path: `/board-columns/${column.id}/delete`,
        body: { moveTasksTo: 'planned' },
        goes: ['The column "Waiting"', '1 task in it, moved to "Planned"'],
      },
      'POST /projects/:projectId/archive': {
        path: `${inProject}/archive`,
        goes: ['The project "demo"', 'No runs under way', '1 queued run'],
      },
      'POST /review-links/:id/end-sessions': {
        path: `/review-links/${link.id}/end-sessions`,
        goes: [linked],
      },
      'DELETE /review-links/:id': { path: `/review-links/${link.id}`, goes: [linked] },
      'POST /review-links/revoke-all': { path: '/review-links/revoke-all', goes: [linked] },
      'DELETE /tasks/:taskId/attachments/:attachmentId': {
        path: `/tasks/${holder.id}/attachments/${attachment.id}`,
        goes: ['The file "notes.md", 11 bytes'],
      },
      'DELETE /chats/:chatId/files/:fileId': {
        path: `/chats/${chat.id}/files/${file.id}`,
        goes: ['The file "notes.md", 11 bytes'],
      },
      'DELETE /tasks/:taskId/kept-work': {
        path: `/tasks/${holder.id}/kept-work`,
        goes: [
          `The work kept for "Holder", at ${kept.slice(0, 7)}`,
          "1 commit that isn't on main",
          '1 changed file',
        ],
      },
      'POST /goals/:goalId/remove-draft': {
        path: `/goals/${goal.id}/remove-draft`,
        goes: ['The draft goal "Rework"', 'The task "Rework home"'],
      },
      'POST /passes/:passId/abandon': {
        path: `/passes/${pass.id}/abandon`,
        goes: [
          `"Polish" in the UI Workbench, on ${git('-C', copy, 'branch', '--show-current')}`,
          'The page "Page"',
          '1 uncommitted file in its folder',
        ],
      },
      'POST /chats/:chatId/merge': {
        path: `/chats/${chat.id}/merge`,
        goes: ['Nothing: this session has no work to merge'],
      },
      'POST /settings/self-update/install-now': {
        path: '/settings/self-update/install-now',
        goes: ['Nothing: no update is waiting'],
      },
      'DELETE /projects/:projectId/trust-grants/:grantId': {
        path: `${inProject}/trust-grants/${grant.id}`,
        goes: ['Allowed in "demo" from now on: curl to https://api.example.com'],
      },
      'DELETE /projects/:projectId/hook-approvals/:hash': {
        path: `${inProject}/hook-approvals/${hash}`,
        goes: ['A Stop hook that runs in "demo"', '{"command":"make done"}'],
      },
      'DELETE /projects/:projectId/network-hosts/:host': {
        path: `${inProject}/network-hosts/registry.example.com`,
        goes: ['Tasks in "demo" can reach registry.example.com'],
      },
      'POST /projects/:projectId/evals/:suiteKey/sweeps': {
        path: `${inProject}/evals/answers/sweeps`,
        body: { ...sweep, capUsd: 1 },
        goes: [
          'Runs of "Answers" on fast, slow',
          'No account pays: it takes no key',
          'At most $1.00',
        ],
      },
    };
    const asksFirst = Object.entries(ACTIONS).filter(([, { who }]) => who === Who.AskFirst);
    expect(Object.keys(calls).sort()).toEqual(asksFirst.map(([route]) => route).sort());

    const before = listEventsAfter(db, 0, 100_000).at(-1)?.seq ?? 0;
    for (const [route, { path, body, goes }] of Object.entries(calls)) {
      const [method = ''] = route.split(' ');
      expect((await asked(method, path, body)).goes, route).toEqual(goes);
    }
    // 10db sizes a new task by itself meanwhile, marked `auto`, and counts what the new project's watchpoints cover.
    const written = listEventsAfter(db, before, 100_000).filter(
      ({ type, data }) => data['auto'] === undefined && type !== EventType.WatchpointCoverageLanded,
    );
    expect(written).toEqual([]);
    expect(git('rev-parse', keptRef(holder.id))).toBe(kept);

    // An agent picks no cap above the one 10db would.
    const over = await asAgent('POST', `${inProject}/evals/answers/sweeps`, {
      ...sweep,
      capUsd: 2,
    });
    expect(over.status, JSON.stringify(over.json)).toBe(403);
    // A thing that isn't there is not asked about.
    expect((await asAgent('DELETE', `${inProject}/trust-grants/${pass.id}`)).status).not.toBe(409);
  });
});
