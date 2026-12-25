import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  ANSWERER_HEADER,
  Answerer,
  AccountCreatedDto,
  AccountDto,
  EvalLiveBillingDto,
  EvalLiveRunDto,
  EvalLivePreviewDto,
  EvalLiveRunState,
  EvalManifest,
  EvalSuiteKey,
  EvalSweepDto,
  EvalSweepId,
  mintId,
  ProjectDto,
} from '@10db/contracts';
import { createStore, insertEvalLiveRun, insertEvalSweep, openDatabase } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../daemon';
import type { Keychain } from '../environment';
import { createEventBus, createStateStore } from '../events';
import { FakeAdapter } from '../sessions';
import { apiClient } from '../../test/api-client';
import { startDaemonWithProfiles } from '../../test/daemon-with-profiles';
import {
  createMemoryKeychain,
  createTempRepo,
  FAKE_SRT,
  homeOutsideTemp,
  isolatedGitEnv,
  type TempDir,
} from '../../test/fixtures';
import { previewHash } from './live-runs';

let base: string;
let homeDir: TempDir;
let repo: TempDir;
let daemon: RunningDaemon;
let keychain: Keychain;
/** What OpenRouter says the key has spent, and who asked with which key. */
let keyUsageUsd: number;
let keyReads: (string | null)[];

const OPENROUTER_KEY = 'sk-or-v1-0123456789abcdef-NEVER-SHOWN';

/** OpenRouter's key read answers with `keyUsageUsd`; nothing else is reached. */
const fakeFetch: typeof fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url !== 'https://openrouter.ai/api/v1/key')
    return Promise.resolve(new Response('', { status: 404 }));
  keyReads.push(new Headers(init?.headers).get('authorization'));
  return Promise.resolve(
    Response.json({ data: { usage: keyUsageUsd, limit: null, limit_remaining: null } }),
  );
};

/** Starts a daemon on the test's data directory; a second start finds what the first left. */
const startIt = (catalogueSnapshot?: string): Promise<RunningDaemon> =>
  startDaemonWithProfiles({
    ...(catalogueSnapshot === undefined ? {} : { catalogueSnapshot }),
    keychain,
    fetch: fakeFetch,
    dataDir: join(base, 'data'),
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    sandbox: {
      tmpRoot: join(base, 't'),
      codexLaneTempRoot: join(base, 'l'),
      filesRoot: join(base, 'r'),
      systemTempRoots: [join(base, 'sys')],
      runtime: FAKE_SRT,
    },
    builderHome: join(homeDir.path, 'home'),
    caffeinate: () => null,
    watch: false,
    tickMs: 3_600_000,
  });

beforeEach(async () => {
  // A short base: a lane temp directory's whole path must fit the sandbox's limit.
  base = realpathSync(mkdtempSync('/tmp/sbl-'));
  homeDir = homeOutsideTemp('sbl');
  mkdirSync(join(homeDir.path, 'home'));
  repo = createTempRepo();
  mkdirSync(join(base, 'sys'));
  keychain = createMemoryKeychain();
  keyUsageUsd = 1;
  keyReads = [];
  daemon = await startIt();
});
afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  rmSync(base, { recursive: true, force: true });
  homeDir.cleanup();
});

const manifest = (): EvalManifest => ({
  suites: [
    {
      key: 'slow',
      definitionPaths: [],
      coveredPaths: [],
      liveCommand: 'sleep 60',
      live: {
        docker: false,
        hosts: [],
        envFiles: [],
        loopback: false,
        timeoutMinutes: 5,
        keys: [],
      },
    },
    {
      key: 'calls-docker',
      definitionPaths: [],
      coveredPaths: [],
      liveCommand: 'docker ps',
      live: {
        docker: false,
        hosts: [],
        envFiles: [],
        loopback: false,
        timeoutMinutes: 5,
        keys: [],
      },
    },
  ],
  gaps: [],
  callPatterns: [],
});

async function send(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) {
  return fetch(`${daemon.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${daemon.token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('a suite’s live run, through the daemon', () => {
  it('runs only what the window showed, one at a time, and never turns Docker on', async () => {
    const project = await apiClient(daemon.url, daemon.token).post('/projects', ProjectDto, {
      name: 'p',
      repoPath: repo.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      defaultRigor: 'light',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const at = `/projects/${project.id}/evals`;
    expect((await send('PUT', `${at}/manifest`, manifest())).status).toBe(200);
    const shown = EvalLivePreviewDto.parse(await (await send('GET', `${at}/slow/live`)).json());
    expect(shown.refusal).toBeNull();

    // A stale window: refused, no row, nothing run.
    const stale = await send('POST', `${at}/slow/live/runs`, { previewHash: 'stale' });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ refusal: 'manifest_changed' });
    const runs = async (suite: string) =>
      z
        .array(EvalLiveRunDto)
        .parse(await (await send('GET', `${at}/live/runs?suite=${suite}`)).json());
    expect(await runs('slow')).toEqual([]);

    // A changed model env since the window: refused the same way, then back to what it showed.
    const withModels = manifest();
    const [slow] = withModels.suites;
    if (slow?.live) slow.live.models = { env: 'MODELS', ids: 'openrouter' };
    expect((await send('PUT', `${at}/manifest`, withModels)).status).toBe(200);
    const modelsChanged = await send('POST', `${at}/slow/live/runs`, {
      previewHash: shown.previewHash,
    });
    expect(modelsChanged.status).toBe(409);
    expect(await modelsChanged.json()).toMatchObject({ refusal: 'manifest_changed' });
    expect((await send('PUT', `${at}/manifest`, manifest())).status).toBe(200);

    // The click starts it; a second click while it runs is refused busy.
    const started = await send('POST', `${at}/slow/live/runs`, { previewHash: shown.previewHash });
    expect(started.status).toBe(201);
    const run = EvalLiveRunDto.parse(await started.json());
    const second = await send('POST', `${at}/slow/live/runs`, { previewHash: shown.previewHash });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ refusal: 'busy' });
    expect((await send('POST', `${at}/live/runs/${run.id}/stop`)).status).toBe(204);
    // Stop answers once the abort is sent; the run settles after.
    await vi.waitFor(
      async () => {
        expect((await runs('slow')).map((r) => r.state)).toEqual([EvalLiveRunState.Stopped]);
      },
      { timeout: 20_000 },
    );

    // A command that calls docker runs without the project's Docker switch ever turning on.
    const docker = EvalLivePreviewDto.parse(
      await (await send('GET', `${at}/calls-docker/live`)).json(),
    );
    expect(
      (await send('POST', `${at}/calls-docker/live/runs`, { previewHash: docker.previewHash }))
        .status,
    ).toBe(201);
    await vi.waitFor(
      async () => {
        expect((await runs('calls-docker'))[0]?.state).not.toBe(EvalLiveRunState.Running);
      },
      { timeout: 20_000 },
    );
    const projects = z.array(ProjectDto).parse(await (await send('GET', '/projects')).json());
    expect(projects.find((p) => p.id === project.id)?.sandboxDocker).toBe(false);
  });

  it('hands the picked account’s key to the run alone, and refuses an account that can’t pay', async () => {
    const api = apiClient(daemon.url, daemon.token);
    const project = await api.post('/projects', ProjectDto, {
      name: 'p',
      repoPath: repo.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      defaultRigor: 'light',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const at = `/projects/${project.id}/evals`;
    const seen = join(repo.path, 'key.seen');
    const stopSeen = join(repo.path, 'stop.seen');
    const paid: EvalManifest = {
      suites: [
        {
          key: 'paid',
          definitionPaths: [],
          coveredPaths: [],
          // Says its line before writing the file the test waits on: the test stops the run once the file
          // exists, and a stop kills the group, so anything printed after it may never reach the tail.
          liveCommand: `echo "said $OPENROUTER_API_KEY"; printenv OPENROUTER_API_KEY > ${seen}; sleep 60`,
          live: {
            docker: false,
            hosts: [],
            envFiles: [],
            loopback: false,
            timeoutMinutes: 5,
            stopCommand: `env > ${stopSeen}`,
            keys: [{ env: 'OPENROUTER_API_KEY', provider: 'openrouter' }],
          },
        },
      ],
      gaps: [],
      callPatterns: [],
    };
    expect((await send('PUT', `${at}/manifest`, paid)).status).toBe(200);
    const { account } = await api.post('/accounts', AccountCreatedDto, {
      kind: 'openrouter',
      label: 'Personal OpenRouter',
    });
    await api.put(`/accounts/${account.id}/secret`, AccountDto, { secret: OPENROUTER_KEY });
    const { account: apiKey } = await api.post('/accounts', AccountCreatedDto, {
      kind: 'anthropic_api_key',
      label: 'Work key',
    });

    // Only the OpenRouter account is offered, and picked though neither the project's account nor the default
    // can pay; another kind is refused before anything runs.
    const billing = EvalLiveBillingDto.parse(
      await (await send('GET', `${at}/paid/live/billing`)).json(),
    );
    expect(billing.accounts.map((a) => a.id)).toEqual([account.id]);
    expect(billing.accountId).toBe(account.id);
    expect(billing).toMatchObject({ provider: 'openrouter', payKinds: ['openrouter'] });
    const shown = EvalLivePreviewDto.parse(await (await send('GET', `${at}/paid/live`)).json());
    const wrong = await send('POST', `${at}/paid/live/runs`, {
      previewHash: shown.previewHash,
      accountId: apiKey.id,
    });
    expect(wrong.status).toBe(400);
    expect(existsSync(seen)).toBe(false);

    const started = await send('POST', `${at}/paid/live/runs`, {
      previewHash: shown.previewHash,
      accountId: account.id,
      capUsd: 5,
    });
    expect(started.status).toBe(201);
    const run = EvalLiveRunDto.parse(await started.json());
    await vi.waitFor(
      () => {
        expect(readFileSync(seen, 'utf8')).toBe(`${OPENROUTER_KEY}\n`);
      },
      { timeout: 20_000 },
    );
    keyUsageUsd = 1.4;
    expect((await send('POST', `${at}/live/runs/${run.id}/stop`)).status).toBe(204);
    const ended = await vi.waitFor(
      async () => {
        const [last] = z
          .array(EvalLiveRunDto)
          .parse(await (await send('GET', `${at}/live/runs?suite=paid`)).json());
        expect(last?.state).toBe(EvalLiveRunState.Stopped);
        return last;
      },
      { timeout: 20_000 },
    );
    // The spend is read with the same key the run spent.
    expect(new Set(keyReads)).toEqual(new Set([`Bearer ${OPENROUTER_KEY}`]));
    expect(ended?.spentUsd).toBeCloseTo(0.4);
    // The stop command, the tail and the log never hold the key.
    expect(readFileSync(stopSeen, 'utf8')).not.toContain(OPENROUTER_KEY);
    expect(ended?.tail).toContain('said [OPENROUTER_API_KEY]');
    expect(ended?.tail).not.toContain(OPENROUTER_KEY);
    const logs = join(base, 'data', 'logs', 'evals');
    expect(readFileSync(join(logs, `${run.id}.log`), 'utf8')).not.toContain(OPENROUTER_KEY);
  });
});

describe('a run a crash left', () => {
  it('is interrupted at the next start, its stop command runs and its command never does', async () => {
    const project = await apiClient(daemon.url, daemon.token).post('/projects', ProjectDto, {
      name: 'p',
      repoPath: repo.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      defaultRigor: 'light',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const ran = join(base, 'command-ran');
    const stopped = join(base, 'stop-ran');
    const suite = {
      key: 'left',
      definitionPaths: [],
      coveredPaths: [],
      liveCommand: `touch ${ran}`,
      live: {
        docker: false,
        hosts: [],
        envFiles: [],
        loopback: false,
        stopCommand: `touch ${stopped}`,
        timeoutMinutes: 5,
      },
    };
    const at = `/projects/${project.id}/evals`;
    expect(
      (await send('PUT', `${at}/manifest`, { suites: [suite], gaps: [], callPatterns: [] })).status,
    ).toBe(200);
    // What a crash leaves: a running row, as the confirm window showed it, with no process behind it.
    const stored = EvalManifest.parse({ suites: [suite], gaps: [], callPatterns: [] }).suites[0];
    if (stored === undefined) throw new Error('no suite');
    daemon.state.write((ctx) =>
      insertEvalLiveRun(ctx, {
        id: mintId('EvalLiveRun'),
        projectId: project.id,
        suiteKey: EvalSuiteKey.parse('left'),
        command: `touch ${ran}`,
        stopCommand: `touch ${stopped}`,
        previewHash: previewHash(stored, project, []),
        docker: false,
        hostsJson: '[]',
        envFilesJson: '[]',
        costShownUsd: null,
        logPath: join(base, 'none.log'),
        modelsJson: null,
        sweepId: null,
      }),
    );
    await daemon.stop();
    daemon = await startIt();
    const listed = async () =>
      z.array(EvalLiveRunDto).parse(await (await send('GET', `${at}/live/runs?suite=left`)).json());
    // The stop command runs after start, in the background; the row says so once it has.
    await vi.waitFor(
      async () => {
        expect((await listed())[0]?.stopRan).toBe(true);
      },
      { timeout: 20_000 },
    );
    expect((await listed()).map((r) => r.state)).toEqual([EvalLiveRunState.Interrupted]);
    expect(existsSync(stopped)).toBe(true);
    expect(existsSync(ran)).toBe(false);
  });
});

describe('a model sweep, through the daemon', () => {
  const at = (projectId: string) => `/projects/${projectId}/evals`;
  const sweepSuite = (timeoutMinutes = 5) => ({
    key: 'sweep',
    definitionPaths: [],
    coveredPaths: [],
    liveCommand: `sh ${join(base, 'run.sh')}`,
    live: {
      docker: false,
      hosts: [],
      envFiles: [],
      loopback: false,
      timeoutMinutes,
      models: { env: 'MODELS', ids: 'openrouter' },
    },
  });
  const report = (slug: string, passed: boolean, cost: number) =>
    JSON.stringify({ passed, slots: [{ slug, passed, gates: {}, cost: { total: String(cost) } }] });

  const reportsDir = () => join(repo.path, 'evals', 'reports', 'sweep');
  /** The shell `case` arms that give `acme/cheap` a fail at 0.2, `acme/mid` a pass at 0.4, any other a pass at 1. */
  const priced = [
    `  acme/cheap) p=false; c=0.2;;`,
    `  acme/mid) p=true; c=0.4;;`,
    `  *) p=true; c=1;;`,
  ];

  /**
   * A project whose suite command writes the report a model earns, as `cases` set `p` and `c` (an arm may write
   * its own or exit first); a committed older report of `acme/dear` (1.0) is the estimates' reference. The
   * command waits for the `release` file before it runs, or after its report, when a test asks it to.
   */
  async function sweepProject(opts: { hold?: 'before' | 'after'; cases?: string[] } = {}) {
    const reports = reportsDir();
    mkdirSync(reports, { recursive: true });
    writeFileSync(join(reports, '20200101T0000000Z.json'), report('acme/dear', true, 1));
    const env = isolatedGitEnv();
    execFileSync('git', ['-C', repo.path, 'add', 'evals/reports/sweep/20200101T0000000Z.json'], {
      env,
    });
    execFileSync('git', ['-C', repo.path, 'commit', '-q', '-m', 'seed report'], { env });
    const hold = `while [ ! -e ${join(base, 'release')} ]; do sleep 0.1; done`;
    writeFileSync(
      join(base, 'run.sh'),
      [
        opts.hold === 'before' ? hold : '',
        'case "$MODELS" in',
        ...(opts.cases ?? priced),
        'esac',
        `printf '{"passed":%s,"slots":[{"slug":"%s","passed":%s,"gates":{},"cost":{"total":"%s"}}]}' "$p" "$MODELS" "$p" "$c" > ${reports}/$(date -u +%Y%m%dT%H%M%S)$$Z.json`,
        opts.hold === 'after' ? hold : '',
      ].join('\n'),
    );
    const price = (output: number, name: string) => ({
      id: name,
      name,
      cost: { input: 1, output },
    });
    // The catalogue the tests share, with the OpenRouter entries the sweep's models are priced from.
    const catalogue = z
      .looseObject({ openrouter: z.looseObject({ models: z.record(z.string(), z.unknown()) }) })
      .parse(
        JSON.parse(
          readFileSync(join(import.meta.dirname, '../../test/fixtures/catalogue.json'), 'utf8'),
        ),
      );
    writeFileSync(
      join(base, 'catalogue.json'),
      JSON.stringify({
        ...catalogue,
        openrouter: {
          models: {
            'acme/cheap': price(1, 'acme/cheap'),
            'acme/mid': price(2, 'acme/mid'),
            'acme/dear': price(4, 'acme/dear'),
          },
        },
      }),
    );
    await daemon.stop();
    daemon = await startIt(join(base, 'catalogue.json'));
    const project = await apiClient(daemon.url, daemon.token).post('/projects', ProjectDto, {
      name: 'p',
      repoPath: repo.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      defaultRigor: 'light',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const manifestWith = (suite: ReturnType<typeof sweepSuite>) => ({
      suites: [suite],
      gaps: [],
      callPatterns: [],
    });
    expect(
      (await send('PUT', `${at(project.id)}/manifest`, manifestWith(sweepSuite()))).status,
    ).toBe(200);
    return { project, manifestWith };
  }

  const latest = async (projectId: string) =>
    z
      .nullable(EvalSweepDto)
      .parse(await (await send('GET', `${at(projectId)}/sweep/sweeps/latest`)).json());
  const shownFor = async (projectId: string, models: string[]) =>
    EvalLivePreviewDto.parse(
      await (await send('GET', `${at(projectId)}/sweep/live?models=${models.join(',')}`)).json(),
    );

  it('a cheapest sweep stops at the first pass, and a later step is skipped, unpaid', async () => {
    const { project } = await sweepProject();
    // The request lists the dearest first; the server runs cheapest first by its own estimates.
    const models = ['acme/dear', 'acme/mid', 'acme/cheap'];
    const shown = await shownFor(project.id, models);
    const started = await send('POST', `${at(project.id)}/sweep/sweeps`, {
      kind: 'cheapest',
      models,
      capUsd: 5,
      previewHash: shown.previewHash,
    });
    expect(started.status).toBe(201);
    await vi.waitFor(
      async () => {
        expect((await latest(project.id))?.state).not.toBe('running');
      },
      { timeout: 30_000 },
    );
    const sweep = await latest(project.id);
    expect(sweep).toMatchObject({ state: 'found', winner: 'acme/mid' });
    expect(sweep?.steps.map((s) => [s.model, s.state])).toEqual([
      ['acme/cheap', 'failed'],
      ['acme/mid', 'passed'],
      ['acme/dear', 'skipped'],
    ]);
    expect(sweep?.spentUsd).toBeCloseTo(0.6);
    expect(sweep?.switchTask).toBeNull();
    // Switch to the winner files one task: a second click, or a reopened window, finds it.
    const switchTo = async () => {
      const filed = await send('POST', `${at(project.id)}/sweep/switch`, {
        model: 'acme/mid',
        slot: null,
      });
      expect(filed.status).toBe(201);
      return z.object({ id: z.string(), title: z.string() }).parse(await filed.json());
    };
    const first = await switchTo();
    expect((await switchTo()).id).toBe(first.id);
    expect((await latest(project.id))?.switchTask).toEqual(first);
  });

  /** Starts a `try` sweep of `models` as the window showed them, and answers once it has ended. */
  async function tryToEnd(projectId: string, models: string[]) {
    const shown = await shownFor(projectId, models);
    const started = await send('POST', `${at(projectId)}/sweep/sweeps`, {
      kind: 'try',
      models,
      capUsd: 5,
      previewHash: shown.previewHash,
    });
    expect(started.status).toBe(201);
    await vi.waitFor(
      async () => {
        expect((await latest(projectId))?.state).not.toBe('running');
      },
      { timeout: 30_000 },
    );
    return latest(projectId);
  }

  it('a step the sandbox refuses before it starts ends the sweep with the run’s own reason', async () => {
    const { project } = await sweepProject({
      cases: [`  acme/cheap) echo 'the sandbox refused the command'; exit 126;;`, ...priced],
    });
    const sweep = await tryToEnd(project.id, ['acme/cheap', 'acme/mid']);
    expect(sweep).toMatchObject({
      state: 'stopped',
      reason: 'refused',
      reasonText: 'the sandbox refused the command',
    });
    expect(sweep?.steps.map((s) => s.state)).toEqual(['stopped', 'skipped']);
  });

  it('a step reads only the report its own run wrote, never one an earlier step dated later', async () => {
    // The first step's report is dated ahead and names the second model too, as a report written in the
    // second the next step starts would; the second step writes none.
    const ahead = join(reportsDir(), '29990101T0000000Z.json');
    const both = JSON.stringify({
      passed: false,
      slots: [
        { slug: 'acme/cheap', passed: false, gates: {}, cost: { total: '0.2' } },
        { slug: 'acme/mid', passed: true, gates: {}, cost: { total: '0.4' } },
      ],
    });
    const { project } = await sweepProject({
      cases: [`  acme/cheap) printf '%s' '${both}' > ${ahead}; exit 0;;`, `  *) exit 1;;`],
    });
    const sweep = await tryToEnd(project.id, ['acme/cheap', 'acme/mid']);
    expect(sweep?.steps.map((s) => [s.model, s.state])).toEqual([
      ['acme/cheap', 'failed'],
      ['acme/mid', 'unreadable'],
    ]);
    expect(sweep).toMatchObject({ state: 'stopped', reason: 'unreadable' });
  });

  it('a Stop that lands after a step wrote its report counts what that run cost', async () => {
    const { project } = await sweepProject({ hold: 'after' });
    const models = ['acme/cheap', 'acme/mid'];
    const shown = await shownFor(project.id, models);
    const started = EvalSweepDto.parse(
      await (
        await send('POST', `${at(project.id)}/sweep/sweeps`, {
          kind: 'try',
          models,
          capUsd: 5,
          previewHash: shown.previewHash,
        })
      ).json(),
    );
    // The first step's report is written and its run holds at the release file.
    await vi.waitFor(
      () => {
        expect(readdirSync(reportsDir())).toHaveLength(2);
      },
      { timeout: 30_000 },
    );
    expect((await send('POST', `${at(project.id)}/sweeps/${started.id}/stop`)).status).toBeLessThan(
      300,
    );
    await vi.waitFor(
      async () => {
        expect((await latest(project.id))?.spentUsd).toBeCloseTo(0.2);
      },
      { timeout: 30_000 },
    );
    const sweep = await latest(project.id);
    expect(sweep).toMatchObject({ state: 'stopped', reason: 'by_you' });
    expect(sweep?.steps.map((s) => [s.state, s.costUsd])).toEqual([
      ['stopped', 0.2],
      ['skipped', null],
    ]);
  });

  it('a suite that changes between steps ends the sweep refused and starts no further step', async () => {
    const { project, manifestWith } = await sweepProject({ hold: 'before' });
    const models = ['acme/cheap', 'acme/mid'];
    const shown = await shownFor(project.id, models);
    expect(
      (
        await send('POST', `${at(project.id)}/sweep/sweeps`, {
          kind: 'try',
          models,
          capUsd: 5,
          previewHash: shown.previewHash,
        })
      ).status,
    ).toBe(201);
    // The first step is running (held at the release file); the suite changes, then it is let go.
    expect(
      (await send('PUT', `${at(project.id)}/manifest`, manifestWith(sweepSuite(6)))).status,
    ).toBe(200);
    writeFileSync(join(base, 'release'), '');
    await vi.waitFor(
      async () => {
        expect((await latest(project.id))?.state).not.toBe('running');
      },
      { timeout: 30_000 },
    );
    const sweep = await latest(project.id);
    expect(sweep).toMatchObject({ state: 'stopped', reason: 'refused' });
    expect(sweep?.steps.map((s) => s.state)).toEqual(['failed', 'skipped']);
    const runs = z
      .array(EvalLiveRunDto)
      .parse(await (await send('GET', `${at(project.id)}/live/runs?suite=sweep`)).json());
    expect(runs).toHaveLength(1);
  });

  it('a restart ends a running sweep interrupted and starts nothing', async () => {
    const project = await apiClient(daemon.url, daemon.token).post('/projects', ProjectDto, {
      name: 'p',
      repoPath: repo.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      defaultRigor: 'light',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const ran = join(base, 'command-ran');
    const sweepId = mintId('EvalSweep');
    const step = (model: string, state: string) =>
      ({ model, state, estimateUsd: null, costUsd: null, runId: null }) as const;
    // What a crash leaves: a running sweep and the run of its first step, with no process behind either.
    // They are written while the daemon is down, since a daemon that stops ends the sweeps it knows.
    await daemon.stop();
    const db = openDatabase(join(base, 'data', '10db.sqlite'));
    createStateStore(createStore(db), createEventBus()).write((ctx) => {
      insertEvalSweep(ctx, {
        id: sweepId,
        projectId: project.id,
        suiteKey: EvalSuiteKey.parse('sweep'),
        kind: 'try',
        capUsd: 5,
        modelsJson: JSON.stringify(['acme/cheap', 'acme/mid']),
        previewHash: 'shown',
        stepsJson: JSON.stringify([step('acme/cheap', 'running'), step('acme/mid', 'waiting')]),
      });
      insertEvalLiveRun(ctx, {
        id: mintId('EvalLiveRun'),
        projectId: project.id,
        suiteKey: EvalSuiteKey.parse('sweep'),
        command: `touch ${ran}`,
        stopCommand: null,
        previewHash: 'shown',
        docker: false,
        hostsJson: '[]',
        envFilesJson: '[]',
        costShownUsd: null,
        logPath: join(base, 'none.log'),
        modelsJson: JSON.stringify(['acme/cheap']),
        sweepId,
      });
    });
    db.$client.close();
    daemon = await startIt();
    const sweep = EvalSweepDto.parse(
      await (await send('GET', `${at(project.id)}/sweeps/${EvalSweepId.parse(sweepId)}`)).json(),
    );
    expect(sweep).toMatchObject({ state: 'stopped', reason: 'interrupted' });
    expect(sweep.steps.map((s) => s.state)).toEqual(['stopped', 'skipped']);
    const runs = z
      .array(EvalLiveRunDto)
      .parse(await (await send('GET', `${at(project.id)}/live/runs?suite=sweep`)).json());
    expect(runs.map((r) => r.state)).toEqual([EvalLiveRunState.Interrupted]);
    expect(existsSync(ran)).toBe(false);
  });
});
