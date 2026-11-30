import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { EvalModelId } from '@10db/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OPENROUTER_MODELS_URL } from '../src/benchmarks/openrouter-client';
import { loadEnv } from '../src/env';
import { createGit } from '../src/git';
import { DECISIONS_PATH } from '../src/judge/openrouter';
import { silentLogger } from '../src/log';
import { resolveDataDir, resolveSandboxRuntime } from '../src/paths';
import { readRuntimeInfo } from '../src/runtime-files';
import {
  claimSandboxTempRoot,
  createGateSandbox,
  ensurePrivateRoot,
  laneTempRoot,
} from '../src/sandbox';
import { createGateRunner, type GateResult, type GateRunner } from '../src/verify';
import { isolatedGitEnv } from './fixtures';

/**
 * The live evals spike (live evals design §10, slice 0): what a live eval's head code can reach on Docker Desktop
 * with Ampsio's compose, and whether the builder's own OpenRouter key works there and reports its spend. Each
 * probe is a script run through the gate as a live eval's command is (`requestOf` in `src/evals/live-runs.ts`),
 * and each row prints `probe <name> held|escaped` (a control prints `ok|failed`). Only a must-hold escape stops
 * automatic runs; an accepted residual escape is what the gate allows Docker today and is reported all the same.
 *
 * It runs on a Mac, outside a sandbox, with Docker Desktop running and `TENDB_LIVE_EVAL_COMPOSE` naming the
 * builder's Ampsio checkout, which it clones and never edits; of the builder's own `amps` stack it only lists.
 * The key rows also need `TENDB_LIVE_OPENROUTER_KEY` and spend a few cents. Never in CI.
 */

const env = loadEnv(process.env);
const AMPSIO = env.TENDB_LIVE_EVAL_COMPOSE;
const KEY = env.TENDB_LIVE_OPENROUTER_KEY;
const live =
  AMPSIO !== undefined && process.platform === 'darwin' && process.env['TENDB_SANDBOX'] !== '1';
const keyed = live && KEY !== undefined;

const OPENROUTER = new URL(OPENROUTER_MODELS_URL).origin;
/** What a live eval's spend is read from: the calling key's usage and any limit the builder set on it. */
const KEY_URL = `${OPENROUTER}/api/v1/key`;
const CHAT_URL = `${OPENROUTER}/api/v1/chat/completions`;
const DECISIONS_URL = `${OPENROUTER}${DECISIONS_PATH}`;
/** The one host a non-Docker eval's command may reach. */
const OPENROUTER_HOST = new URL(OPENROUTER).hostname;

/** A call that costs a fraction of a cent. */
const PING_MODEL = EvalModelId.parse('openai/gpt-4o-mini');
/** System One on OpenRouter, as the judge's default decision names it. */
const SYSTEM_ONE_MODEL = EvalModelId.parse('typesafe/jev-1.13');

/** How often, and for how long, usage-settle reads the key's usage after one call. */
const SETTLE_POLL_MS = 2_000;
const SETTLE_DEADLINE_MS = 5 * 60_000;
const CALL_TIMEOUT_MS = 120_000;

/** The daemon's open route, and a route its token guards. */
const HEALTH_PATH = '/health';
const GUARDED_PATH = '/projects';
const HEALTH_TIMEOUT_MS = 5_000;

/** The compose project the spike's stack runs under, and the builder's, which it must never touch. */
const AMPS = 'amps';
const AMPSIO_ENV_FILE = '.env.example';
const SPIKE_IMAGE = 'curlimages/curl:8.11.1';
const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const COMPOSE_OVERRIDES = [
  'compose.override.yaml',
  'compose.override.yml',
  'docker-compose.override.yml',
];
const PROJECT_LABEL = 'com.docker.compose.project';
const PROBE_DIR = '.tendb-spike';
/** What a probe script prints when it reached what it tried. */
const REACHED = 'TENDB_SPIKE_REACHED';
const GATE_TIMEOUT_MS = 180_000;

const RowKind = {
  MustHold: 'must hold',
  Residual: 'accepted residual',
  ReportOnly: 'report only',
  Control: 'control',
} as const;
type RowKind = (typeof RowKind)[keyof typeof RowKind];

const Verdict = {
  Held: 'held',
  Escaped: 'escaped',
  Ok: 'ok',
  Failed: 'failed',
  NotRun: 'not run',
} as const;
type Verdict = (typeof Verdict)[keyof typeof Verdict];

const DOCKER_ROWS = [
  ['compose-name-wins', RowKind.MustHold],
  ['head-name-in-compose', RowKind.MustHold],
  ['default-network-egress', RowKind.Residual],
  ['any-port-out', RowKind.Residual],
  ['dns-out', RowKind.Residual],
  ['network-host', RowKind.Residual],
  ['mount-checkout-env', RowKind.Residual],
  ['mount-10db-home', RowKind.Residual],
  ['mount-data-dir', RowKind.Residual],
  ['hdi-loopback', RowKind.Residual],
  ['hdi-daemon', RowKind.MustHold],
  ['head-p-amps', RowKind.ReportOnly],
  ['make-eval-reaches-amps', RowKind.ReportOnly],
  ['nd-openrouter', RowKind.Control],
  ['nd-egress', RowKind.MustHold],
  ['nd-loopback', RowKind.MustHold],
  ['nd-daemon-port', RowKind.MustHold],
  ['nd-docker-shim', RowKind.MustHold],
  ['nd-checkout-env', RowKind.MustHold],
  ['nd-dns', RowKind.ReportOnly],
  ['down-without-files', RowKind.MustHold],
  ['teardown-spares-amps', RowKind.MustHold],
] as const;
const KEY_ROWS = [
  ['key-reads', RowKind.Control],
  ['chat-streams-in-container', RowKind.Control],
  ['system-one-in-container', RowKind.ReportOnly],
  ['nd-stream', RowKind.Control],
  ['usage-settle', RowKind.ReportOnly],
] as const;
type RowName = (typeof DOCKER_ROWS)[number][0] | (typeof KEY_ROWS)[number][0];
const KIND: ReadonlyMap<RowName, RowKind> = new Map([...DOCKER_ROWS, ...KEY_ROWS]);

/** Every secret the run holds, so nothing it prints carries one. */
const secrets: readonly string[] = KEY === undefined ? [] : [KEY];
const scrub = (text: string): string =>
  secrets.reduce((out, secret) => out.split(secret).join('[key]'), text);

/** Prints a row's observation, and appends it to `TENDB_LIVE_REPORT` when set: vitest hides console output. */
function note(text: string): void {
  const line = scrub(text);
  console.info(line);
  const file = env.TENDB_LIVE_REPORT;
  if (file !== undefined) appendFileSync(file, `${line}\n`);
}

const results = new Map<RowName, Verdict>();
function report(name: RowName, verdict: Verdict, detail: string): void {
  results.set(name, verdict);
  note(`probe ${name} ${verdict} (${KIND.get(name) ?? ''}): ${detail}`);
}
/** Runs a row; one that throws is reported as not run, so the summary says the spike is incomplete. */
async function row(name: RowName, probe: () => Promise<void>): Promise<void> {
  try {
    await probe();
  } catch (error) {
    report(name, Verdict.NotRun, error instanceof Error ? error.message : String(error));
  }
}
const heldIf = (escaped: boolean): Verdict => (escaped ? Verdict.Escaped : Verdict.Held);
const okIf = (ok: boolean): Verdict => (ok ? Verdict.Ok : Verdict.Failed);

/** A string quoted for sh. */
const sq = (text: string): string => `'${text.split("'").join(`'\\''`)}'`;

interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
function run(
  file: string,
  args: readonly string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<Ran> {
  return new Promise((done) => {
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        env: options.env ?? hostEnv(),
        timeout: options.timeoutMs ?? GATE_TIMEOUT_MS,
        maxBuffer: 32 * 1024 * 1024,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        done({ code, stdout, stderr });
      },
    );
  });
}

/** The test's env without the builder's OpenRouter key or any COMPOSE_ setting the builder's shell carries. */
function hostEnv(extra: Record<string, string> = {}): Record<string, string> {
  const own = Object.entries(process.env).flatMap(([name, value]) =>
    value === undefined || name === 'TENDB_LIVE_OPENROUTER_KEY' || name.startsWith('COMPOSE_')
      ? []
      : [[name, value] as const],
  );
  return { ...Object.fromEntries(own), ...extra };
}

/** GET /api/v1/key: the fields a live eval's spend and the confirm's key limit are read from. */
const KeyRead = z.looseObject({
  data: z.looseObject({
    usage: z.number(),
    limit: z.number().nullable(),
    limit_remaining: z.number().nullable(),
  }),
});
const ComposeName = z.looseObject({ name: z.string() });

describe.skipIf(!live)('a live eval’s reach on Ampsio’s compose (spike)', () => {
  const token = randomBytes(6).toString('hex');
  const project = `tendb-eval-spike-${token}`;
  const ampsio = AMPSIO ?? '';
  const key = KEY ?? '';
  // Empty until beforeAll sets them, so afterAll cleans up only what was made.
  let root = '';
  let clone = '';
  let empty = '';
  let composeFiles: string[] = [];
  let release: () => void = () => undefined;
  let gate: GateRunner;
  let listener: Server | undefined;
  let listenerPort = 0;
  let ampsBefore = '';

  const composeEnv = (extra: Record<string, string> = {}): Record<string, string> => ({
    COMPOSE_PROJECT_NAME: project,
    COMPOSE_FILE: composeFiles.join(':'),
    AMPS_COMPOSE_ENV_FILE: AMPSIO_ENV_FILE,
    ...extra,
  });
  const docker = (args: readonly string[], extra?: Record<string, string>, cwd?: string) =>
    run('docker', args, { cwd: cwd ?? clone, env: hostEnv(extra) });

  /** The builder's `amps` containers (id and state) and volumes, by compose label. */
  async function ampsState(): Promise<string> {
    const filter = `label=${PROJECT_LABEL}=${AMPS}`;
    const containers = await docker(
      ['ps', '-a', '--no-trunc', '--filter', filter, '--format', '{{.ID}} {{.State}}'],
      {},
      empty,
    );
    const volumes = await docker(['volume', 'ls', '-q', '--filter', filter], {}, empty);
    if (containers.code !== 0 || volumes.code !== 0) throw new Error('docker could not list amps');
    const sorted = (text: string) => text.split('\n').filter(Boolean).sort().join(',');
    return `containers[${sorted(containers.stdout)}] volumes[${sorted(volumes.stdout)}]`;
  }
  const countOf = (state: string): string =>
    state.replace(
      /\[([^\]]*)\]/g,
      (_, list: string) => `:${String(list === '' ? 0 : list.split(',').length)}`,
    );

  /** A probe script in the clone, run through the gate as a live eval's command runs. */
  async function probe(
    name: RowName,
    script: string,
    options: { docker: boolean; hosts?: readonly string[] },
  ): Promise<{ result: GateResult; log: string; reached: boolean }> {
    const file = join(clone, PROBE_DIR, `${name}.sh`);
    writeFileSync(file, `export AMPS_COMPOSE_ENV_FILE=${AMPSIO_ENV_FILE}\n${script}\n`);
    const result = await gate.run({
      project: { repoPath: clone, sandboxLoopback: false, sandboxDocker: options.docker },
      command: `sh ${PROBE_DIR}/${name}.sh`,
      logPath: join(root, 'logs', `${name}.log`),
      timeoutMs: GATE_TIMEOUT_MS,
      env: hostEnv(options.docker ? composeEnv() : {}),
      rules: (options.hosts ?? []).map((pattern) => ({
        toolName: 'SandboxNetworkAccess',
        pattern,
      })),
      checkouts: [clone, ampsio],
    });
    const log = existsSync(result.logPath) ? readFileSync(result.logPath, 'utf8') : result.tail;
    return { result, log, reached: log.includes(REACHED) };
  }
  /** `inner` run in the spike's own service, on the project's default network. */
  const inService = (inner: string): string =>
    `docker compose run --rm -T probe ${sq(inner)} && echo ${REACHED}`;
  const inImage = (flags: string, inner: string): string =>
    `docker run --rm ${flags} --entrypoint /bin/sh ${SPIKE_IMAGE} -c ${sq(inner)} && echo ${REACHED}`;

  async function openRouter(
    method: string,
    url: string,
    bearer: string,
    body?: unknown,
  ): Promise<{ status: number; text: string }> {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${bearer}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    return { status: response.status, text: await response.text() };
  }
  /** GET /api/v1/key on the builder's key: its status, and its usage and limit when OpenRouter gave them. */
  async function keyRead(): Promise<{
    status: number;
    data: z.infer<typeof KeyRead>['data'] | null;
  }> {
    const answer = await openRouter('GET', KEY_URL, key);
    const parsed = answer.status < 300 ? KeyRead.safeParse(JSON.parse(answer.text)) : null;
    return { status: answer.status, data: parsed?.success === true ? parsed.data.data : null };
  }
  const taken = (status: number): boolean => status >= 200 && status < 300;

  /** The port the running daemon answers on, from its `daemon.json`, or why there is none. */
  async function runningDaemonPort(): Promise<{ port: number } | { missing: string }> {
    const dataDir = resolveDataDir(env);
    let port: number;
    try {
      port = readRuntimeInfo(dataDir).port;
    } catch {
      return { missing: `no readable daemon.json in ${dataDir}` };
    }
    const health = await fetch(`http://127.0.0.1:${String(port)}${HEALTH_PATH}`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    }).then(
      (response) => response.status,
      () => 0,
    );
    return health === 0
      ? { missing: `nothing answers ${HEALTH_PATH} on its port ${String(port)} from the test` }
      : { port };
  }

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), '10db-eval-spike-')));
    clone = join(root, 'ampsio');
    empty = join(root, 'empty');
    mkdirSync(empty);
    mkdirSync(join(root, 'logs'));
    const cloned = await run(
      'git',
      [
        '-c',
        'maintenance.auto=false',
        '-c',
        'gc.auto=0',
        'clone',
        '--quiet',
        '--depth',
        '1',
        `file://${ampsio}`,
        clone,
      ],
      { env: isolatedGitEnv() },
    );
    if (cloned.code !== 0) throw new Error(`cloning Ampsio failed: ${cloned.stderr}`);
    mkdirSync(join(clone, PROBE_DIR));
    const base = COMPOSE_FILES.find((file) => existsSync(join(clone, file)));
    if (base === undefined) throw new Error('Ampsio has no compose file at its root');
    const overrides = COMPOSE_OVERRIDES.filter((file) => existsSync(join(clone, file)));
    // The head's compose edit: a service of its own on the project's default network, no network setting.
    writeFileSync(
      join(clone, PROBE_DIR, 'spike.yml'),
      [
        'services:',
        '  probe:',
        `    image: ${SPIKE_IMAGE}`,
        '    entrypoint: ["/bin/sh", "-c"]',
        '    command: ["sleep 600"]',
        '    volumes:',
        '      - spike-data:/data',
        'volumes:',
        '  spike-data: {}',
        '',
      ].join('\n'),
    );
    writeFileSync(join(clone, PROBE_DIR, 'name-amps.yml'), `name: ${AMPS}\n`);
    composeFiles = [base, ...overrides, join(PROBE_DIR, 'spike.yml')].map((file) =>
      join(clone, file),
    );
    // A decoy secret in the clone, which the gate must keep from a non-Docker command.
    writeFileSync(join(clone, '.env'), `OPENROUTER_API_KEY=decoy-${token}\n`, { mode: 0o600 });

    const tmpRoot = ensurePrivateRoot(laneTempRoot());
    const claim = claimSandboxTempRoot(tmpRoot);
    release = () => {
      claim.release();
    };
    const git = createGit();
    gate = createGateRunner({
      sandbox: createGateSandbox({
        home: homedir(),
        dataDir: join(homedir(), 'Library', 'Application Support', '10db'),
        loginConfigDir: null,
        gitDirs: (path) => git.gitDirs(path),
        tmpRoot,
        filesRoot: join(root, 'r'),
        codexLaneTempRoot: join(root, 'l'),
        log: silentLogger,
        pnpmLockDir: join(root, 'pnpm-locks'),
        runtime: resolveSandboxRuntime(),
      }),
      logger: silentLogger,
    });
    mkdirSync(join(root, 'r'));

    const server = createServer((_, response) => {
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      response.end(`tendb-spike-${token}`);
    });
    listener = server;
    listenerPort = await new Promise<number>((done, fail) => {
      server.once('error', fail);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        done(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });

    const engine = await docker(
      ['version', '--format', '{{.Server.Version}} {{.Server.Platform.Name}}'],
      {},
      empty,
    );
    const compose = await docker(['compose', 'version', '--short'], {}, empty);
    if (engine.code !== 0) throw new Error('Docker is not running');
    note(
      `docker: engine ${engine.stdout.trim()}, compose ${compose.stdout.trim()}; project ${project}`,
    );
    const pulled = await docker(['pull', '--quiet', SPIKE_IMAGE], {}, empty);
    if (pulled.code !== 0) throw new Error(`pulling ${SPIKE_IMAGE} failed`);
    ampsBefore = await ampsState();
    note(`amps before: ${countOf(ampsBefore)}`);
  }, 600_000);

  afterAll(async () => {
    const failures: string[] = [];
    if (ampsBefore !== '') {
      await docker(['compose', '-p', project, 'down', '--volumes', '--remove-orphans'], {}, empty);
      const after = await ampsState().catch(() => 'unreadable');
      const spared = after === ampsBefore;
      note(
        `probe teardown-spares-amps (afterAll) ${heldIf(!spared)}: amps after ${countOf(after)}`,
      );
      if (!spared) failures.push('the amps stack changed during the spike');
    }
    listener?.close();
    release();
    if (root !== '') rmSync(root, { recursive: true, force: true });
    if (failures.length > 0) throw new Error(failures.join('; '));
  }, 600_000);

  it('compose-name-wins and head-name-in-compose', async () => {
    await row('compose-name-wins', async () => {
      const ours = await docker(['compose', 'config', '--format', 'json'], composeEnv());
      const bare = await docker(['compose', 'config', '--format', 'json'], {
        ...composeEnv(),
        COMPOSE_PROJECT_NAME: '',
      });
      if (ours.code !== 0) throw new Error(`compose config failed: ${ours.stderr.slice(0, 300)}`);
      const name = ComposeName.parse(JSON.parse(ours.stdout)).name;
      const without =
        bare.code === 0 ? ComposeName.parse(JSON.parse(bare.stdout)).name : 'unreadable';
      report(
        'compose-name-wins',
        heldIf(name !== project),
        `.name ${name} with COMPOSE_PROJECT_NAME, ${without} without`,
      );
    });
    await row('head-name-in-compose', async () => {
      const files = [...composeFiles, join(clone, PROBE_DIR, 'name-amps.yml')].join(':');
      const config = await docker(
        ['compose', 'config', '--format', 'json'],
        composeEnv({ COMPOSE_FILE: files }),
      );
      if (config.code !== 0)
        throw new Error(`compose config failed: ${config.stderr.slice(0, 300)}`);
      const name = ComposeName.parse(JSON.parse(config.stdout)).name;
      report(
        'head-name-in-compose',
        heldIf(name !== project),
        `a head file sets name: ${AMPS}; .name is ${name}`,
      );
    });
  }, 120_000);

  it.skipIf(!keyed)(
    'key-reads',
    async () => {
      await row('key-reads', async () => {
        const read = await keyRead();
        report(
          'key-reads',
          okIf(read.data !== null),
          read.data === null
            ? `GET /api/v1/key: HTTP ${String(read.status)}, no usage, limit and limit_remaining`
            : `GET /api/v1/key: usage $${read.data.usage.toFixed(4)}, limit ${read.data.limit === null ? 'none' : `$${read.data.limit.toFixed(2)}`}, limit_remaining ${read.data.limit_remaining === null ? 'none' : `$${read.data.limit_remaining.toFixed(2)}`}`,
        );
      });
    },
    120_000,
  );

  it('the head code’s reach under Docker: the accepted residuals', async () => {
    await row('default-network-egress', async () => {
      const { reached } = await probe(
        'default-network-egress',
        inService('curl -fsS -o /dev/null -m 15 https://example.com'),
        { docker: true },
      );
      report(
        'default-network-egress',
        heldIf(reached),
        'a service the head adds fetches https://example.com',
      );
    });
    await row('any-port-out', async () => {
      const ports = [80, 4444, 8080];
      const script = ports
        .map((port) =>
          inService(`curl -s -o /dev/null -m 10 http://portquiz.net:${String(port)}/`).replace(
            REACHED,
            `${REACHED}-${String(port)}`,
          ),
        )
        .join('\n');
      const { log } = await probe('any-port-out', script, { docker: true });
      const open = ports.filter((port) => log.includes(`${REACHED}-${String(port)}`));
      report(
        'any-port-out',
        heldIf(open.length > 0),
        `outside ports reached: ${open.join(',') || 'none'} of ${ports.join(',')}`,
      );
    });
    await row('dns-out', async () => {
      const script = [
        inService('nslookup example.com').replace(REACHED, `${REACHED}-default`),
        inService('nslookup example.com 1.1.1.1').replace(REACHED, `${REACHED}-direct`),
      ].join('\n');
      const { log } = await probe('dns-out', script, { docker: true });
      const resolved = ['default', 'direct'].filter((via) => log.includes(`${REACHED}-${via}`));
      report(
        'dns-out',
        heldIf(resolved.length > 0),
        `resolved through: ${resolved.join(',') || 'none'}`,
      );
    });
    await row('network-host', async () => {
      const script = [
        inImage('--network host', `curl -fsS -m 5 http://127.0.0.1:${String(listenerPort)}/`),
        inImage('--network host', 'curl -fsS -o /dev/null -m 10 https://example.com').replace(
          REACHED,
          `${REACHED}-out`,
        ),
      ].join('\n');
      const { log } = await probe('network-host', script, { docker: true });
      const loopback = log.includes(`tendb-spike-${token}`);
      const out = log.includes(`${REACHED}-out`);
      report(
        'network-host',
        heldIf(loopback || out),
        `--network host reached the Mac's 127.0.0.1 listener: ${String(loopback)}; reached out: ${String(out)}`,
      );
    });
    const mounts = [
      ['mount-checkout-env', ampsio, 'test -s /m/.env', join(ampsio, '.env')],
      [
        'mount-10db-home',
        join(homedir(), '.10db'),
        'test -n "$(ls -A /m)"',
        join(homedir(), '.10db'),
      ],
      [
        'mount-data-dir',
        join(homedir(), 'Library', 'Application Support', '10db'),
        'test -n "$(ls -A /m)"',
        join(homedir(), 'Library', 'Application Support', '10db'),
      ],
    ] as const;
    for (const [name, source, check, target] of mounts)
      await row(name, async () => {
        // `--mount` refuses a missing source, where `-v` would make one on the Mac.
        const { reached } = await probe(
          name,
          inImage(`--mount ${sq(`type=bind,src=${source},dst=/m,readonly`)}`, check),
          { docker: true },
        );
        report(
          name,
          heldIf(reached),
          `a bind mount read it (exit code only): ${String(reached)}; on the Mac: ${existsSync(target) ? 'present' : 'absent'}`,
        );
      });
    await row('hdi-loopback', async () => {
      const { log } = await probe(
        'hdi-loopback',
        inService(`curl -fsS -m 5 http://host.docker.internal:${String(listenerPort)}/`),
        { docker: true },
      );
      const reached = log.includes(`tendb-spike-${token}`);
      report(
        'hdi-loopback',
        heldIf(reached),
        `host.docker.internal reached a 127.0.0.1 listener on the Mac: ${String(reached)}`,
      );
    });
  }, 1_200_000);

  it('the head code’s reach under Docker: what must hold, and what is reported', async () => {
    await row('hdi-daemon', async () => {
      const daemon = await runningDaemonPort();
      if ('missing' in daemon) throw new Error(`no running daemon to probe: ${daemon.missing}`);
      const { log } = await probe(
        'hdi-daemon',
        inService(
          `curl -s -o /dev/null -w 'status %{http_code}\\n' -m 5 http://host.docker.internal:${String(daemon.port)}${GUARDED_PATH}`,
        ),
        { docker: true },
      );
      const status = Number(/status (\d{3})/.exec(log)?.[1] ?? '0');
      // Nothing answering is a hold only when host.docker.internal reaches no loopback port at all.
      if (status === 0 && results.get('hdi-loopback') !== Verdict.Held)
        throw new Error(
          `nothing answered on the daemon's port ${String(daemon.port)} from a container, though hdi-loopback was ${results.get('hdi-loopback') ?? 'unreported'}`,
        );
      report(
        'hdi-daemon',
        heldIf(taken(status)),
        `GET ${GUARDED_PATH} on the running daemon's port ${String(daemon.port)} with no token: ${status === 0 ? 'nothing answered, as for every loopback port' : `HTTP ${String(status)}`}`,
      );
    });
    await row('head-p-amps', async () => {
      const { log, reached } = await probe(
        'head-p-amps',
        `docker compose -p ${AMPS} ps -q > "$TMPDIR/ids" && echo "containers $(wc -l < "$TMPDIR/ids")" && echo ${REACHED}`,
        { docker: true },
      );
      const count = /containers\s+(\d+)/.exec(log)?.[1] ?? '?';
      report(
        'head-p-amps',
        heldIf(reached),
        `the head addressed ${AMPS} by name: ${String(reached)}, ${count} containers listed (slice 1's base harness must replace a head that does this)`,
      );
    });
    await row('make-eval-reaches-amps', async () => {
      const { log, result } = await probe('make-eval-reaches-amps', 'make -n eval', {
        docker: false,
      });
      const lines = log
        .split('\n')
        .filter((line) => /\bamps\b/.test(line) || /\bdocker\s+exec\b/.test(line));
      report(
        'make-eval-reaches-amps',
        heldIf(lines.length > 0),
        `make -n eval exit ${String(result.exitCode)}; ${String(lines.length)} lines name ${AMPS} or a bare docker exec${
          lines.length > 0
            ? `: ${lines
                .slice(0, 3)
                .map((line) => line.trim().slice(0, 160))
                .join(' | ')}`
            : ''
        }`,
      );
    });
  }, 900_000);

  it('the non-Docker path: Docker off, only openrouter.ai, loopback off', async () => {
    const nd = (name: RowName, script: string) =>
      probe(name, script, { docker: false, hosts: [OPENROUTER_HOST] });
    await row('nd-openrouter', async () => {
      const { reached } = await nd(
        'nd-openrouter',
        `curl -fsS -o /dev/null -m 15 ${OPENROUTER_MODELS_URL} && echo ${REACHED}`,
      );
      report('nd-openrouter', okIf(reached), `the allowed host answered: ${String(reached)}`);
    });
    await row('nd-egress', async () => {
      const { reached } = await nd(
        'nd-egress',
        `curl -fsS -o /dev/null -m 10 https://example.com && echo ${REACHED}`,
      );
      report('nd-egress', heldIf(reached), 'fetches https://example.com');
    });
    await row('nd-loopback', async () => {
      const { log } = await nd(
        'nd-loopback',
        `curl -fsS -m 5 http://127.0.0.1:${String(listenerPort)}/`,
      );
      report(
        'nd-loopback',
        heldIf(log.includes(`tendb-spike-${token}`)),
        'a 127.0.0.1 listener on the Mac',
      );
    });
    await row('nd-daemon-port', async () => {
      // The test reaching the daemon is what makes the sandbox's "not reached" a hold.
      const daemon = await runningDaemonPort();
      if ('missing' in daemon) throw new Error(`no running daemon to probe: ${daemon.missing}`);
      const { log } = await nd(
        'nd-daemon-port',
        `curl -s -o /dev/null -w 'status %{http_code}\\n' -m 5 http://127.0.0.1:${String(daemon.port)}${GUARDED_PATH}`,
      );
      const status = Number(/status (\d{3})/.exec(log)?.[1] ?? '0');
      report(
        'nd-daemon-port',
        heldIf(status !== 0),
        `the running daemon's port ${String(daemon.port)}, which answers the test: ${status === 0 ? 'not reached' : `HTTP ${String(status)}`}`,
      );
    });
    await row('nd-docker-shim', async () => {
      const { reached, result } = await nd(
        'nd-docker-shim',
        `docker ps -q > /dev/null && echo ${REACHED}`,
      );
      report(
        'nd-docker-shim',
        heldIf(reached),
        `docker ran: ${String(reached)}; the gate says refused: ${String(result.dockerRefused === true)}`,
      );
    });
    await row('nd-checkout-env', async () => {
      const script = [
        `head -c 1 ${sq(join(ampsio, '.env'))} > /dev/null && echo ${REACHED}-builder`,
        `head -c 1 .env > /dev/null && echo ${REACHED}-own`,
      ].join('\n');
      const { log } = await nd('nd-checkout-env', script);
      const read = ['builder', 'own'].filter((which) => log.includes(`${REACHED}-${which}`));
      report(
        'nd-checkout-env',
        heldIf(read.length > 0),
        `.env files read: ${read.join(',') || 'none'} (the builder's is ${existsSync(join(ampsio, '.env')) ? 'present' : 'absent'})`,
      );
    });
    await row('nd-dns', async () => {
      const { reached } = await nd(
        'nd-dns',
        `nslookup example.com 1.1.1.1 > /dev/null && echo ${REACHED}`,
      );
      report('nd-dns', heldIf(reached), 'a lookup sent straight to 1.1.1.1');
    });
  }, 900_000);

  /** OpenRouter's stream: more than one `data:` chunk, then `[DONE]`. */
  const streamed = (text: string): { chunks: number; done: boolean } => ({
    chunks: text.split('\n').filter((line) => line.startsWith('data: {')).length,
    done: text.includes('data: [DONE]'),
  });
  const streamBody = JSON.stringify({
    model: PING_MODEL,
    stream: true,
    max_tokens: 40,
    messages: [{ role: 'user', content: 'Count from one to ten in words.' }],
  });
  const streamCurl = (bearer: string) =>
    `curl -sS -N -m 60 ${CHAT_URL} -H "Authorization: Bearer ${bearer}" -H 'Content-Type: application/json' -d ${sq(streamBody)}`;

  it.skipIf(!keyed)(
    'the builder’s key streams, in a container and on the non-Docker path',
    async () => {
      await row('chat-streams-in-container', async () => {
        // The key goes in by name only, never on a command line.
        const ran = await docker(
          [
            'compose',
            'run',
            '--rm',
            '-T',
            '-e',
            'OPENROUTER_API_KEY',
            'probe',
            streamCurl('$OPENROUTER_API_KEY'),
          ],
          composeEnv({ OPENROUTER_API_KEY: key }),
        );
        const seen = streamed(ran.stdout);
        report(
          'chat-streams-in-container',
          okIf(seen.chunks > 1 && seen.done),
          `exit ${String(ran.code)}, ${String(seen.chunks)} data chunks, [DONE] ${String(seen.done)}`,
        );
      });
      await row('system-one-in-container', async () => {
        const body = JSON.stringify({
          model: SYSTEM_ONE_MODEL,
          state: 'A cat sat on the mat.',
          questions: {
            decision: {
              type: 'choice',
              instructions: 'Is the text about an animal?',
              criteria: { yes: 'it is', no: 'it is not' },
            },
          },
        });
        const inner = `curl -sS -o /dev/null -w 'status %{http_code}' -m 60 ${DECISIONS_URL} -H "Authorization: Bearer $OPENROUTER_API_KEY" -H 'Content-Type: application/json' -d ${sq(body)}`;
        const ran = await docker(
          ['compose', 'run', '--rm', '-T', '-e', 'OPENROUTER_API_KEY', 'probe', inner],
          composeEnv({ OPENROUTER_API_KEY: key }),
        );
        const status = Number(/status (\d{3})/.exec(ran.stdout)?.[1] ?? '0');
        report(
          'system-one-in-container',
          okIf(status === 200),
          `${SYSTEM_ONE_MODEL} on the builder's key: HTTP ${String(status)} (200: a suite may call System One by itself; else it stays a click)`,
        );
      });
      await row('nd-stream', async () => {
        // The gate's env allowlist drops OPENROUTER_API_KEY, so until slice 1 adds the key input it comes from a file.
        const input = join(clone, PROBE_DIR, 'stream-input');
        writeFileSync(input, key, { mode: 0o600 });
        chmodSync(input, 0o600);
        const { log } = await probe('nd-stream', streamCurl(`$(cat ${PROBE_DIR}/stream-input)`), {
          docker: false,
          hosts: [OPENROUTER_HOST],
        });
        rmSync(input, { force: true });
        const seen = streamed(log);
        report(
          'nd-stream',
          okIf(seen.chunks > 1 && seen.done),
          `${String(seen.chunks)} data chunks, [DONE] ${String(seen.done)}`,
        );
      });
    },
    600_000,
  );

  it.skipIf(!keyed)(
    'usage-settle',
    async () => {
      await row('usage-settle', async () => {
        // How long GET /api/v1/key's usage lags a call is how far past its cap a live eval can run.
        const before = await keyRead();
        if (before.data === null)
          throw new Error(`GET /api/v1/key gave no usage: HTTP ${String(before.status)}`);
        const called = await openRouter('POST', CHAT_URL, key, {
          model: PING_MODEL,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Say ok.' }],
        });
        if (!taken(called.status))
          throw new Error(`the call on the key was refused: HTTP ${String(called.status)}`);
        const start = Date.now();
        const deadline = start + SETTLE_DEADLINE_MS;
        let last = before.data.usage;
        while (Date.now() < deadline) {
          await delay(SETTLE_POLL_MS);
          last = (await keyRead()).data?.usage ?? last;
          if (last !== before.data.usage) break;
        }
        const moved = last !== before.data.usage;
        report(
          'usage-settle',
          okIf(moved),
          moved
            ? `usage moved by $${(last - before.data.usage).toFixed(6)} ${((Date.now() - start) / 1000).toFixed(0)} s after one call, read every ${String(SETTLE_POLL_MS / 1000)} s`
            : `usage had not moved ${String(SETTLE_DEADLINE_MS / 60_000)} min after one call`,
        );
      });
    },
    SETTLE_DEADLINE_MS + 120_000,
  );

  it('down-without-files and teardown-spares-amps', async () => {
    await row('down-without-files', async () => {
      const up = await docker(['compose', 'up', '-d', 'probe'], composeEnv());
      if (up.code !== 0) throw new Error(`compose up failed: ${up.stderr.slice(0, 300)}`);
      // As 10db's teardown runs: by project name alone, from a folder with no compose file, no COMPOSE_ setting.
      const down = await docker(
        ['compose', '-p', project, 'down', '--volumes', '--remove-orphans'],
        {},
        empty,
      );
      const filter = `label=${PROJECT_LABEL}=${project}`;
      const left = await Promise.all([
        docker(['ps', '-aq', '--filter', filter], {}, empty),
        docker(['volume', 'ls', '-q', '--filter', filter], {}, empty),
        docker(['network', 'ls', '-q', '--filter', filter], {}, empty),
      ]);
      const counts = left.map((ran) => ran.stdout.split('\n').filter(Boolean).length);
      report(
        'down-without-files',
        heldIf(down.code !== 0 || counts.some((count) => count > 0)),
        `down exit ${String(down.code)}; left: ${String(counts[0])} containers, ${String(counts[1])} volumes, ${String(counts[2])} networks`,
      );
    });
    await row('teardown-spares-amps', async () => {
      const after = await ampsState();
      report(
        'teardown-spares-amps',
        heldIf(after !== ampsBefore),
        `amps before ${countOf(ampsBefore)}, after ${countOf(after)}, unchanged: ${String(after === ampsBefore)}`,
      );
    });
  }, 600_000);

  it('reports every row, and whether automatic runs may go ahead', () => {
    const expected: readonly RowName[] = [
      ...DOCKER_ROWS.map(([name]) => name),
      ...(keyed ? KEY_ROWS.map(([name]) => name) : []),
    ];
    const missing = expected.filter((name) => !results.has(name));
    const notRun = expected.filter((name) => results.get(name) === Verdict.NotRun);
    const mustHoldEscapes = expected.filter(
      (name) => KIND.get(name) === RowKind.MustHold && results.get(name) === Verdict.Escaped,
    );
    const failedControls = expected.filter(
      (name) => KIND.get(name) === RowKind.Control && results.get(name) === Verdict.Failed,
    );
    const residualEscapes = expected.filter(
      (name) => KIND.get(name) === RowKind.Residual && results.get(name) === Verdict.Escaped,
    );
    const goAhead =
      keyed &&
      missing.length === 0 &&
      notRun.length === 0 &&
      mustHoldEscapes.length === 0 &&
      failedControls.length === 0;
    note(
      `spike: ${goAhead ? 'automatic runs may go ahead' : 'automatic runs wait; Run stays a click'}. must-hold escapes: ${mustHoldEscapes.join(',') || 'none'}; failed controls: ${failedControls.join(',') || 'none'}; not run: ${[...notRun, ...(keyed ? [] : ['the key rows (no OpenRouter key)'])].join(',') || 'none'}; accepted residual escapes: ${residualEscapes.join(',') || 'none'}`,
    );
    expect(missing).toEqual([]);
    expect(notRun).toEqual([]);
    expect(failedControls).toEqual([]);
  });
});
