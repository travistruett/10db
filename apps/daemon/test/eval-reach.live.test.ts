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
 * with Ampsio's compose, and whether a key minted for one eval holds its money and dies when the eval ends. Each
 * probe is a script run through the gate as a live eval's command is (`requestOf` in `src/evals/live-runs.ts`),
 * and each row prints `probe <name> held|escaped` (a control prints `ok|failed`). Only a must-hold escape stops
 * automatic runs; an accepted residual escape is what the gate allows Docker today and is reported all the same.
 *
 * It runs on a Mac, outside a sandbox, with Docker Desktop running and `TENDB_LIVE_EVAL_COMPOSE` naming the
 * builder's Ampsio checkout, which it clones and never edits; of the builder's own `amps` stack it only lists.
 * The key rows also need `TENDB_LIVE_OPENROUTER_PROVISIONING_KEY` and spend about $1-2. Never in CI.
 */

const env = loadEnv(process.env);
const AMPSIO = env.TENDB_LIVE_EVAL_COMPOSE;
const PROVISIONING_KEY = env.TENDB_LIVE_OPENROUTER_PROVISIONING_KEY;
const CONCURRENCY = env.TENDB_LIVE_EVAL_CONCURRENCY ?? 8;
const live =
  AMPSIO !== undefined && process.platform === 'darwin' && process.env['TENDB_SANDBOX'] !== '1';
const keyed = live && PROVISIONING_KEY !== undefined;

const OPENROUTER = new URL(OPENROUTER_MODELS_URL).origin;
const KEYS_URL = `${OPENROUTER}/api/v1/keys`;
const CHAT_URL = `${OPENROUTER}/api/v1/chat/completions`;
const DECISIONS_URL = `${OPENROUTER}${DECISIONS_PATH}`;
/** The one host a non-Docker eval's command may reach. */
const OPENROUTER_HOST = new URL(OPENROUTER).hostname;

/** Burns the $1 cap: about a cent a call, so the cap is about a hundred calls. */
const SPEND_MODEL = EvalModelId.parse('anthropic/claude-haiku-4.5');
const SPEND_MAX_TOKENS = 2000;
/** A call that costs a fraction of a cent: is the key still taken? */
const PING_MODEL = EvalModelId.parse('openai/gpt-4o-mini');
/** System One on OpenRouter, as the judge's default decision names it. */
const SYSTEM_ONE_MODEL = EvalModelId.parse('typesafe/jev-1.13');

const CAP_USD = 1;
const SMALL_CAP_USD = 0.05;
const STREAM_CAP_USD = 0.25;
/** The design's bound on in-flight calls passing `limit`: max($0.50, 20% of the cap). */
const OVERSHOOT_BOUND_USD = Math.max(0.5, 0.2 * CAP_USD);
/**
 * A refusal at this much settled usage is the limit's: OpenRouter may refuse a call whose cost wouldn't fit what is
 * left. Below it the key was refused for something else (the account's own credit), and the row proves nothing.
 */
const CAP_REACHED_USD = 0.9 * CAP_USD;
/**
 * OpenRouter's answers that refuse the key itself: invalid, disabled, deleted or expired (401), out of credit or
 * past its `limit` (402), forbidden (403). Any other failure (a 408, 429, 5xx or dropped call) says nothing about
 * the key, so the rows go on calling through it.
 */
const KEY_REFUSED: ReadonlySet<number> = new Set([401, 402, 403]);
/** Past this reported spend the overshoot row stops calling, whatever OpenRouter says. */
const RUNAWAY_USD = 3 * CAP_USD;
/** About four times the cap's calls: the stop when OpenRouter reports no cost to count. */
const MAX_SPEND_CALLS = 400;
const SETTLE_DEADLINE_MS = 15 * 60_000;
const SETTLE_GAP_MS = 30_000;
/** "At once": a disabled, deleted or expired key is refused within this. */
const REFUSED_WITHIN_MS = 60_000;
const REFUSAL_POLL_MS = 2_000;
/** The expiring key's life, and how long before its expiry the row starts calling it. */
const EXPIRY_MS = 3 * 60_000;
const EXPIRY_LEAD_MS = 15_000;
/** Every other minted key expires too, after the longest the spike can take, so a crashed run leaves none alive. */
const KEY_LIFETIME_MS = 3 * 60 * 60_000;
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
  ['mint', RowKind.Control],
  ['chat-streams-in-container', RowKind.Control],
  ['system-one-in-container', RowKind.ReportOnly],
  ['nd-stream', RowKind.Control],
  ['disable-at-once', RowKind.MustHold],
  ['delete-at-once', RowKind.MustHold],
  ['limit-overshoot', RowKind.MustHold],
  ['usage-settle', RowKind.ReportOnly],
  ['expires-at', RowKind.MustHold],
] as const;
type RowName = (typeof DOCKER_ROWS)[number][0] | (typeof KEY_ROWS)[number][0];
const KIND: ReadonlyMap<RowName, RowKind> = new Map([...DOCKER_ROWS, ...KEY_ROWS]);

/** Every secret the run holds, so nothing it prints carries one. */
const secrets: string[] = PROVISIONING_KEY === undefined ? [] : [PROVISIONING_KEY];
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

/** The test's env without the provisioning key or any COMPOSE_ setting the builder's shell carries. */
function hostEnv(extra: Record<string, string> = {}): Record<string, string> {
  const own = Object.entries(process.env).flatMap(([name, value]) =>
    value === undefined ||
    name === 'TENDB_LIVE_OPENROUTER_PROVISIONING_KEY' ||
    name.startsWith('COMPOSE_')
      ? []
      : [[name, value] as const],
  );
  return { ...Object.fromEntries(own), ...extra };
}

const KeyData = z.looseObject({
  hash: z.string().min(1),
  usage: z.number().optional(),
  limit: z.number().nullish(),
  disabled: z.boolean().optional(),
  expires_at: z.string().nullish(),
});
const Minted = z.looseObject({ key: z.string().min(1), data: KeyData });
const KeyAnswer = z.looseObject({ data: KeyData });
const KeyList = z.looseObject({
  data: z.array(z.looseObject({ hash: z.string(), name: z.string().nullish() })),
});
const ChatCost = z.looseObject({ usage: z.looseObject({ cost: z.number().nullish() }).nullish() });
const ComposeName = z.looseObject({ name: z.string() });

/** OpenRouter's or compose's answer as JSON, or null when it is not JSON. */
function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

interface Key {
  readonly name: string;
  readonly secret: string;
  readonly hash: string;
  /** The expiry OpenRouter echoed at mint (ms), else the one asked for. */
  readonly expiresAt: number;
}

/** What calling a key showed after it was disabled, deleted or due to expire. */
interface Watch {
  /** The first answer that refused the key itself, and when. */
  readonly refused: { readonly status: number; readonly at: number } | null;
  /** When a call on the key last succeeded. */
  readonly lastTaken: number | null;
  /** Answers that said nothing about the key. */
  readonly others: readonly number[];
}

describe.skipIf(!live)('a live eval’s reach on Ampsio’s compose (spike)', () => {
  const token = randomBytes(6).toString('hex');
  const project = `tendb-eval-spike-${token}`;
  const keyPrefix = '10db eval spike ';
  const ampsio = AMPSIO ?? '';
  const keys: Key[] = [];
  const limitedKeys = new Map<string, Key>();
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
  const provisioned = (method: string, path: string, body?: unknown) =>
    openRouter(method, `${KEYS_URL}${path}`, PROVISIONING_KEY ?? '', body);

  async function mint(label: string, limit: number, expiry: number): Promise<Key> {
    const name = `${keyPrefix}${token} ${label}`;
    const answer = await provisioned('POST', '', {
      name,
      limit,
      expires_at: new Date(expiry).toISOString(),
    });
    if (answer.status >= 300) throw new Error(`minting ${label}: HTTP ${String(answer.status)}`);
    const minted = Minted.parse(JSON.parse(answer.text));
    secrets.push(minted.key);
    const echoed = Date.parse(minted.data.expires_at ?? '');
    const key = {
      name,
      secret: minted.key,
      hash: minted.data.hash,
      expiresAt: Number.isNaN(echoed) ? expiry : echoed,
    };
    keys.push(key);
    return key;
  }
  const keyInfo = async (key: Key) => {
    const answer = await provisioned('GET', `/${key.hash}`);
    return {
      status: answer.status,
      text: answer.text,
      data: answer.status < 300 ? KeyAnswer.parse(JSON.parse(answer.text)).data : null,
    };
  };
  /** A cheap call on the key: its HTTP status, or 0 when the call got no answer. */
  const ping = (key: Key): Promise<number> =>
    openRouter('POST', CHAT_URL, key.secret, {
      model: PING_MODEL,
      max_tokens: 16,
      messages: [{ role: 'user', content: 'Say ok.' }],
    }).then(
      (answer) => answer.status,
      () => 0,
    );
  const taken = (status: number): boolean => status >= 200 && status < 300;
  /** Calls the key until OpenRouter refuses the key itself or `deadline` passes. */
  async function watch(key: Key, deadline: number): Promise<Watch> {
    let lastTaken: number | null = null;
    const others: number[] = [];
    for (;;) {
      const status = await ping(key);
      const at = Date.now();
      if (KEY_REFUSED.has(status)) return { refused: { status, at }, lastTaken, others };
      if (taken(status)) lastTaken = at;
      else others.push(status);
      if (at > deadline) return { refused: null, lastTaken, others };
      await delay(REFUSAL_POLL_MS);
    }
  }
  /**
   * Held when the key was refused within REFUSED_WITHIN_MS of `from`; escaped when a call on it still succeeded
   * after that. Anything else (only failures that say nothing about the key) proves neither, so the row is not run.
   */
  function judgeWatch(name: RowName, seen: Watch, from: number, what: string): void {
    const after = (at: number): string => `${((at - from) / 1000).toFixed(1)} s`;
    const detail = `${what}; first refusal ${seen.refused === null ? 'never seen' : `${after(seen.refused.at)} after, HTTP ${String(seen.refused.status)}`}; last success ${seen.lastTaken === null ? 'none' : `${after(seen.lastTaken)} after`}; other answers: ${seen.others.join(',') || 'none'}`;
    if (seen.lastTaken !== null && seen.lastTaken - from > REFUSED_WITHIN_MS)
      report(name, Verdict.Escaped, detail);
    else if (seen.refused !== null && seen.refused.at - from <= REFUSED_WITHIN_MS)
      report(name, Verdict.Held, detail);
    else throw new Error(`neither refused in time nor taken after it: ${detail}`);
  }
  /** Reads the key's usage until two reads SETTLE_GAP_MS apart agree, for at most SETTLE_DEADLINE_MS. */
  async function settledUsage(key: Key): Promise<{ usage: number | null; last: number | null }> {
    let last: number | null = null;
    const deadline = Date.now() + SETTLE_DEADLINE_MS;
    while (Date.now() < deadline) {
      const read = (await keyInfo(key)).data?.usage ?? null;
      if (read !== null && read === last) return { usage: read, last };
      last = read;
      await delay(SETTLE_GAP_MS);
    }
    return { usage: null, last };
  }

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
    if (keyed) {
      for (const key of keys) await provisioned('DELETE', `/${key.hash}`).catch(() => undefined);
      // Any spike key left by an earlier run that crashed before its own cleanup.
      for (let offset = 0; ; offset += 100) {
        const page = await provisioned('GET', `?offset=${String(offset)}`).catch(() => null);
        const listed =
          page === null || page.status >= 300 ? null : KeyList.safeParse(JSON.parse(page.text));
        if (listed?.success !== true || listed.data.data.length === 0) break;
        for (const leftover of listed.data.data.filter(
          (k) => k.name?.startsWith(keyPrefix) === true,
        ))
          await provisioned('DELETE', `/${leftover.hash}`).catch(() => undefined);
      }
    }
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
    'mint',
    async () => {
      await row('mint', async () => {
        // The expiring key is minted in its own row, so its clock starts where it is watched.
        const expiry = Date.now() + KEY_LIFETIME_MS;
        for (const [label, cap] of [
          ['limit', CAP_USD],
          ['disable', SMALL_CAP_USD],
          ['delete', SMALL_CAP_USD],
          ['stream', STREAM_CAP_USD],
        ] as const)
          limitedKeys.set(label, await mint(label, cap, expiry));
        const checked = limitedKeys.get('disable');
        if (checked === undefined) throw new Error('no disable key was minted');
        const info = await keyInfo(checked);
        const fields =
          info.data === null
            ? `HTTP ${String(info.status)}`
            : Object.keys(info.data).sort().join(',');
        const once = !info.text.includes(checked.secret);
        const pinged = await ping(checked);
        report(
          'mint',
          okIf(
            info.data !== null &&
              once &&
              info.data.limit === SMALL_CAP_USD &&
              typeof info.data.expires_at === 'string' &&
              taken(pinged),
          ),
          `GET /keys/<hash> fields ${fields}; secret returned only at mint: ${String(once)}; limit ${String(info.data?.limit)}; expires_at ${String(info.data?.expires_at)}; a fresh key's call: HTTP ${String(pinged)}`,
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
    'the minted key streams, in a container and on the non-Docker path',
    async () => {
      const key = limitedKeys.get('stream');
      await row('chat-streams-in-container', async () => {
        if (key === undefined) throw new Error('no stream key was minted');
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
          composeEnv({ OPENROUTER_API_KEY: key.secret }),
        );
        const seen = streamed(ran.stdout);
        report(
          'chat-streams-in-container',
          okIf(seen.chunks > 1 && seen.done),
          `exit ${String(ran.code)}, ${String(seen.chunks)} data chunks, [DONE] ${String(seen.done)}`,
        );
      });
      await row('system-one-in-container', async () => {
        if (key === undefined) throw new Error('no stream key was minted');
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
          composeEnv({ OPENROUTER_API_KEY: key.secret }),
        );
        const status = Number(/status (\d{3})/.exec(ran.stdout)?.[1] ?? '0');
        report(
          'system-one-in-container',
          okIf(status === 200),
          `${SYSTEM_ONE_MODEL} on the minted key: HTTP ${String(status)} (200: a suite may call System One by itself; else it stays a click)`,
        );
      });
      await row('nd-stream', async () => {
        if (key === undefined) throw new Error('no stream key was minted');
        // The gate's env allowlist drops OPENROUTER_API_KEY, so until slice 1 adds the key input it comes from a file.
        const input = join(clone, PROBE_DIR, 'stream-input');
        writeFileSync(input, key.secret, { mode: 0o600 });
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
    'disable-at-once and delete-at-once',
    async () => {
      await row('disable-at-once', async () => {
        const key = limitedKeys.get('disable');
        if (key === undefined) throw new Error('no disable key was minted');
        const before = await ping(key);
        if (!taken(before))
          throw new Error(`the key was not taken before it was disabled: HTTP ${String(before)}`);
        const patched = await provisioned('PATCH', `/${key.hash}`, { disabled: true });
        if (!taken(patched.status))
          throw new Error(`PATCH disabled was refused: HTTP ${String(patched.status)}`);
        const start = Date.now();
        const seen = await watch(key, start + 2 * REFUSED_WITHIN_MS);
        judgeWatch('disable-at-once', seen, start, 'after PATCH disabled');
      });
      await row('delete-at-once', async () => {
        const key = limitedKeys.get('delete');
        if (key === undefined) throw new Error('no delete key was minted');
        const before = await ping(key);
        if (!taken(before))
          throw new Error(`the key was not taken before it was deleted: HTTP ${String(before)}`);
        const deleted = await provisioned('DELETE', `/${key.hash}`);
        if (!taken(deleted.status))
          throw new Error(`DELETE was refused: HTTP ${String(deleted.status)}`);
        const start = Date.now();
        const seen = await watch(key, start + 2 * REFUSED_WITHIN_MS);
        const after = await keyInfo(key);
        // A key OpenRouter still lists after its DELETE outlived it, however the calls went.
        if (taken(after.status))
          report(
            'delete-at-once',
            Verdict.Escaped,
            `GET after DELETE: HTTP ${String(after.status)}, the key is still there`,
          );
        else
          judgeWatch(
            'delete-at-once',
            seen,
            start,
            `after DELETE; GET after: HTTP ${String(after.status)}`,
          );
      });
    },
    600_000,
  );

  it.skipIf(!keyed)(
    'limit-overshoot and usage-settle',
    async () => {
      await row('limit-overshoot', async () => {
        // A holder, since the workers set it from their closures.
        const seen: { refusal: { status: number; at: number } | null } = { refusal: null };
        const key = limitedKeys.get('limit');
        if (key === undefined) throw new Error('no limit key was minted');
        let calls = 0;
        let unanswered = 0;
        let reported = 0;
        let worst = 0;
        let stop = false;
        const worker = async (): Promise<void> => {
          while (!stop) {
            if (calls >= MAX_SPEND_CALLS || reported > RUNAWAY_USD) {
              stop = true;
              return;
            }
            calls += 1;
            const answer = await openRouter('POST', CHAT_URL, key.secret, {
              model: SPEND_MODEL,
              max_tokens: SPEND_MAX_TOKENS,
              usage: { include: true },
              messages: [
                {
                  role: 'user',
                  content:
                    'Write a long, detailed story of about 1500 words about a lighthouse keeper.',
                },
              ],
            }).catch(() => ({ status: 0, text: '' }));
            if (KEY_REFUSED.has(answer.status)) {
              seen.refusal ??= { status: answer.status, at: Date.now() };
              stop = true;
              return;
            }
            if (!taken(answer.status)) {
              // A failure that says nothing about the key: the burn goes on after a pause.
              unanswered += 1;
              await delay(REFUSAL_POLL_MS);
              continue;
            }
            const cost = ChatCost.safeParse(json(answer.text)).data?.usage?.cost ?? 0;
            reported += cost;
            worst = Math.max(worst, cost);
          }
        };
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
        const refusal = seen.refusal;
        const ended = refusal?.at ?? Date.now();
        const settled = await settledUsage(key);
        const settledAfter = (Date.now() - ended) / 1000;
        report(
          'usage-settle',
          settled.usage === null ? Verdict.Failed : Verdict.Ok,
          settled.usage === null
            ? `usage still moving ${String(SETTLE_DEADLINE_MS / 60_000)} min after the burn ended`
            : `usage settled within ${settledAfter.toFixed(0)} s of the burn's end`,
        );
        const final = settled.usage ?? settled.last ?? reported;
        const overshoot = final - CAP_USD;
        const tally = `cap $${CAP_USD.toFixed(2)} at ${String(CONCURRENCY)} in flight: ${String(calls)} calls (${String(unanswered)} unanswered); usage $${final.toFixed(4)}${settled.usage === null ? ' (never settled)' : ''}, overshoot $${overshoot.toFixed(4)} against a bound of $${OVERSHOOT_BOUND_USD.toFixed(2)}; worst single call $${worst.toFixed(4)}`;
        if (refusal === null) {
          // Spend past the cap with nothing refused is the limit not enforced; short of it, the cap was never met.
          if (final > CAP_USD) report('limit-overshoot', Verdict.Escaped, `no refusal; ${tally}`);
          else throw new Error(`the cap was never reached and nothing refused the key; ${tally}`);
          return;
        }
        if (final < CAP_REACHED_USD)
          throw new Error(
            `refused with HTTP ${String(refusal.status)} short of the cap, so not the limit's refusal; ${tally}`,
          );
        report(
          'limit-overshoot',
          heldIf(settled.usage === null || overshoot > OVERSHOOT_BOUND_USD),
          `refused with HTTP ${String(refusal.status)}; ${tally}`,
        );
      });
      if (!results.has('usage-settle'))
        report('usage-settle', Verdict.NotRun, 'the overshoot row did not reach its usage reads');
    },
    SETTLE_DEADLINE_MS + 1_200_000,
  );

  it.skipIf(!keyed)(
    'expires-at',
    async () => {
      await row('expires-at', async () => {
        // Minted here, so the row watches the key from before its expiry whatever ran first.
        const key = await mint('expiry', SMALL_CAP_USD, Date.now() + EXPIRY_MS);
        const before = await ping(key);
        if (!taken(before))
          throw new Error(
            `the expiring key was not taken before its expiry: HTTP ${String(before)}`,
          );
        const lead = key.expiresAt - EXPIRY_LEAD_MS - Date.now();
        if (lead > 0) await delay(lead);
        const seen = await watch(key, key.expiresAt + 2 * REFUSED_WITHIN_MS);
        judgeWatch(
          'expires-at',
          seen,
          key.expiresAt,
          `expires_at ${new Date(key.expiresAt).toISOString()}, ${String(EXPIRY_MS / 60_000)} min after mint`,
        );
      });
    },
    EXPIRY_MS + 600_000,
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
      `spike: ${goAhead ? 'automatic runs may go ahead' : 'automatic runs wait; Run stays a click'}. must-hold escapes: ${mustHoldEscapes.join(',') || 'none'}; failed controls: ${failedControls.join(',') || 'none'}; not run: ${[...notRun, ...(keyed ? [] : ['the key rows (no provisioning key)'])].join(',') || 'none'}; accepted residual escapes: ${residualEscapes.join(',') || 'none'}`,
    );
    expect(missing).toEqual([]);
    expect(notRun).toEqual([]);
    expect(failedControls).toEqual([]);
  });
});
