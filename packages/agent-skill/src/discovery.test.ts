import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AGENT_SKILL_TOKEN_FILE } from '@10db/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildAgentSkill } from './build';
import { COMMAND_NAMES } from './commands';
import { appDirIn } from './connection';

const Listing = z.strictObject({
  format: z.literal(1),
  skillVersion: z.string().nullable(),
  skillVersionState: z.enum(['ok', 'missing', 'invalid']),
  run: z.string(),
  discovery: z.array(z.string()),
  commands: z.array(
    z.strictObject({
      name: z.string(),
      usage: z.string(),
      effect: z.enum(['read', 'action', 'conditional']),
      writesWhen: z.string().nullable(),
      summary: z.string(),
      options: z.array(z.strictObject({ name: z.string(), meaning: z.string() })),
      aliasOf: z.string().nullable(),
      aliases: z.array(z.string()),
    }),
  ),
});

const root = mkdtempSync(join(tmpdir(), 'tendb-discovery-'));
const skill = join(root, 'skill');
const home = join(root, 'home');
const empty = join(root, 'empty');
let version = '';

beforeAll(async () => {
  mkdirSync(home);
  mkdirSync(empty);
  ({ version } = await buildAgentSkill(skill));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** The built CLI, from an empty folder; never synchronous, which would stop a server here answering. */
async function cli(...args: string[]) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(skill, 'tendb.mjs'), ...args],
      { cwd: empty, env: { HOME: home, PATH: process.env['PATH'] } },
    );
    return { code: 0, stdout, stderr };
  } catch (e) {
    return z.object({ code: z.number(), stdout: z.string(), stderr: z.string() }).parse(e);
  }
}

async function ok(...args: string[]): Promise<string> {
  const ran = await cli(...args);
  expect(ran.stderr).toBe('');
  expect(ran.code).toBe(0);
  return ran.stdout;
}

const listing = async (...args: string[]) => Listing.parse(JSON.parse(await ok(...args)));

describe('10db-task discovery, bundled, with no app, project or token', () => {
  // Value: protects=an agent can learn the installed CLI's commands and version offline; fails_when=help
  // needs the app, drops a registered command, or states a wrong signature or version; why_new=the CLI is
  // the contract every agent session reads before it acts, and no test ran it without a daemon;
  // no_claim=each usage line matches what its command parses.
  it('lists every command, its signature and the installed version', async () => {
    const all = await listing('help', '--json');
    expect(all.commands.map((c) => c.name)).toEqual(COMMAND_NAMES);
    expect(await listing('--help', '--json')).toEqual(all);
    expect(all).toMatchObject({ skillVersion: version, skillVersionState: 'ok' });
    const named = (name: string) => all.commands.find((c) => c.name === name);
    expect(named('pages')).toMatchObject({
      effect: 'read',
      usage:
        'pages <projectId|name> [--file <path>]... [--route <route>]... [--propose <page.json>] [--expect <digest>]',
    });
    expect(named('inbox')).toMatchObject({ effect: 'read', aliases: ['inbox-item'] });
    expect(named('inbox-item')).toMatchObject({ aliasOf: 'inbox', usage: 'inbox-item <inboxId>' });
    expect(named('answer')).toMatchObject({
      effect: 'action',
      usage: 'answer <inboxId> <choice> [note]',
    });
    for (const name of ['task', 'overview', 'batch'])
      expect(named(name)).toMatchObject({ effect: 'read' });

    const index = await ok('help');
    expect(await ok('--help')).toBe(index);
    expect(await ok('help', 'help')).toBe(index);
    expect(await ok('--version', '--help')).toBe(index);
    for (const name of COMMAND_NAMES)
      expect(index).toMatch(new RegExp(`^${name} +(read|action|conditional) `, 'm'));

    const pages = await ok('help', 'pages');
    expect(await ok('pages', '--help')).toBe(pages);
    expect(pages).toContain(`usage: node tendb.mjs ${named('pages')?.usage ?? ''}\n`);
    for (const flag of ['--file <path>', '--route <route>', '--propose <page.json>'])
      expect(pages).toContain(flag);
    expect(await ok('help', 'inbox-item')).toContain('usage: node tendb.mjs inbox-item <inboxId>');
    expect(await ok('help', 'status')).toContain('usage: node tendb.mjs status [--json]\n');

    const versionFile = join(skill, 'VERSION');
    const shipped = readFileSync(versionFile, 'utf8');
    expect(await ok('--version')).toBe(`${version}\n`);
    for (const [state, text] of [
      ['invalid', 'not a digest\n'],
      ['missing', null],
    ] as const) {
      if (text === null) rmSync(versionFile);
      else writeFileSync(versionFile, text);
      expect(await ok('--version')).toBe(`unknown (VERSION ${state})\n`);
      expect(await listing('help', '--json')).toMatchObject({
        skillVersion: null,
        skillVersionState: state,
      });
    }
    writeFileSync(versionFile, shipped);
  });

  // Value: protects=asking for help never performs the action asked about; fails_when=--help reaches the
  // app, or a free-text note that only mentions it is taken for a request for help; why_new=permissions: help
  // on start, create, answer or retry must not spend or write; no_claim=every command was tried.
  it('calls nothing when asked for help on an action, and keeps a note that mentions it', async () => {
    const calls: { url: string; body: string }[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        calls.push({ url: `${request.method ?? ''} ${request.url ?? ''}`, body });
        response.end(JSON.stringify({ id: 'inb_1', title: 'Which?' }));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = z.object({ port: z.number() }).parse(server.address());
    // A well-formed id, so a retry that isn't taken for help gets as far as the app.
    const run = 'ws_01a00000-0000-7000-8000-000000000001';
    const appDir = appDirIn(home);
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(appDir, 'daemon.json'), JSON.stringify({ port: address.port }));
    writeFileSync(join(appDir, AGENT_SKILL_TOKEN_FILE), 'fictional-token');
    try {
      for (const args of [
        ['start', 'tsk_1', '--help'],
        ['create', 'prj_1', 'draft.json', '--help'],
        ['answer', 'inb_1', '--help'],
        ['answer', 'inb_1', 'Keep', '--help'],
        ['retry', run, '--help'],
        ['help', 'ship'],
      ]) {
        expect(await ok(...args)).toContain('usage: node tendb.mjs ');
      }
      // Where a note would start, `--json` asks for the same help as a program reads it: it is no note.
      const asJson = [
        await cli('answer', 'inb_1', 'Keep', '--help', '--json'),
        await cli('retry', run, '--help', '--json'),
      ];
      expect(calls).toEqual([]);
      expect(
        asJson.map((ran) => Listing.parse(JSON.parse(ran.stdout)).commands.map((c) => c.name)),
      ).toEqual([['answer'], ['retry']]);

      await ok('answer', 'inb_1', 'Keep', 'see', '--help');
      expect(calls).toEqual([
        { url: 'POST /inbox/inb_1/answer', body: '{"choice":"Keep","note":"see --help"}' },
      ]);
    } finally {
      server.close();
      rmSync(appDir, { recursive: true });
    }
  });

  // Value: protects=a harness reads one project's night without another's data; fails_when=a repeated
  // date is silently resolved, a scoped read writes, or it prints another project's or machine-wide
  // fields; why_new=escaped bug: report took the first of two --since dates and had no scoped read;
  // no_claim=the daemon's figures are right.
  it('reads one project of the night report as JSON, and refuses ambiguous flags first', async () => {
    const other = 'other-secret';
    const projectOf = (projectId: string, name: string) => ({
      projectId,
      name,
      delivery: 'pr',
      groups: [],
      verifiedLandings: 0,
      unverifiedLandings: 1,
      lead: { median: null, p90: null },
      loopFiledRuns: 0,
      loopFiledRunsWithoutRoot: 0,
      roots: [
        {
          taskId:
            name === 'widgets'
              ? 'tsk_01a00000-0000-7000-8000-000000000001'
              : 'tsk_01a00000-0000-7000-8000-000000000002',
          title: `${name} task`,
          landing: 'unverified',
          landedAt: '2026-12-13T03:00:00.000Z',
          leadHours: null,
          runs: 1,
          followUpRuns: 0,
          sessions: 1,
          handoffs: 0,
          checkMinutes: 0,
          planSharePercent: 0,
          codexTokens: 0,
        },
      ],
      handoffCauses: [],
      asksByKind: [{ name: `${name}-card`, count: 1 }],
      otherCardsByKind: [],
      falseSuccesses: 0,
      stopped: [{ name: `failed: ${name}`, count: 1 }],
      checkFailures: { total: 0, flaky: 0, ownOrBase: 0 },
      heldHours: [],
      lanes: {
        laneCap: 2,
        averageActiveLanes: 0,
        blockedMinutes: 0,
        idleLaneMinutesWithEligibleWork: 0,
        minutesAtProjectCap: 0,
        minutesMachineLanesFull: 0,
        minutesNoQueuedWork: 60,
        waitMinutesByKind: [{ name: 'dependency', count: 5 }],
        oldestReadyMinutes: null,
      },
    });
    const mine = 'prj_01a00000-0000-7000-8000-000000000001';
    const theirs = 'prj_01a00000-0000-7000-8000-000000000002';
    const idle = 'prj_01a00000-0000-7000-8000-000000000003';
    const window = {
      since: '2026-12-12T08:00:00.000Z',
      until: '2026-12-13T08:00:00.000Z',
      generatedAt: '2026-12-13T09:00:00.000Z',
    };
    const report = {
      ...window,
      projects: [projectOf(mine, 'widgets'), projectOf(theirs, other)],
      assumptions: [{ project: other, question: other, assumed: null, outcome: '', fact: other }],
      decisionsNeeded: [{ project: other, title: other }],
      setupHealth: [],
      skipped: [],
      accounts: [],
      reviewRounds: { tasks: 0, rows: [], raised: [] },
      constraint: `${other} is at its cap`,
      notes: [],
      markdown: `# ${other}`,
      path: null,
    };
    const projects = [
      [mine, 'widgets'],
      [theirs, other],
      [idle, 'idle'],
    ].map(([id, name]) => ({
      id,
      name,
      repoPath: `/Users/someone/${String(name)}`,
      areas: [],
      hazards: [],
      delivery: 'pr',
      baseBranch: 'main',
      landing: 'manual',
      landingBranch: null,
      accountId: null,
      fallbackAccountId: null,
      defaultRigor: null,
      flakeQuarantineAfter: null,
      gateCommand: null,
      changedCheckCommand: null,
      precheckCommand: null,
      prTitlePrefix: null,
      maxLanes: 2,
      workspaceMode: null,
      sandboxLoopback: null,
      sandboxDocker: null,
    }));
    const calls: string[] = [];
    let reportStatus = 200;
    const server = createServer((request, response) => {
      calls.push(`${request.method ?? ''} ${request.url ?? ''}`);
      if (request.url === '/projects') response.end(JSON.stringify(projects));
      else {
        response.statusCode = reportStatus;
        response.end(JSON.stringify(report));
      }
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = z.object({ port: z.number() }).parse(server.address());
    const appDir = appDirIn(home);
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(appDir, 'daemon.json'), JSON.stringify({ port: address.port }));
    writeFileSync(join(appDir, AGENT_SKILL_TOKEN_FILE), 'fictional-token');
    const refused = async (...args: string[]) => {
      const ran = await cli('report', ...args);
      expect({ args, code: ran.code, stdout: ran.stdout }).toEqual({ args, code: 1, stdout: '' });
      return ran.stderr;
    };
    const scoped = ['--project', 'widgets', '--json'];
    try {
      const twice = ['--since', '2026-12-12', '--since', '2026-12-13', '--until', '2026-12-13'];
      expect(await refused(...twice)).toContain('--since is given twice');
      for (const args of [
        [...twice, ...scoped],
        ['--until', '2026-12-13', '--until', '2026-12-13'],
        [...scoped, '--save'],
        ['--project', 'widgets', '--save'],
        ['--json'],
        ['--project', 'widgets'],
        ['--json', '--project'],
        [...scoped, '--since'],
        [...scoped, '--since', ''],
        [...scoped, '--all'],
        [...scoped, 'extra'],
      ])
        await refused(...args);
      expect(calls).toEqual([]);

      const byName = await ok('report', ...scoped, '--since', '2026-12-12');
      expect(calls).toEqual(['GET /projects', 'GET /night-report?since=2026-12-12']);
      expect(JSON.parse(byName)).toMatchObject({
        format: 1,
        ...window,
        project: { id: mine, name: 'widgets' },
        report: {
          unverifiedLandings: 1,
          lead: { median: null, p90: null },
          falseSuccesses: 0,
          roots: [{ taskId: 'tsk_01a00000-0000-7000-8000-000000000001', landing: 'unverified' }],
          lanes: { waitMinutesByKind: [{ name: 'dependency', count: 5 }] },
        },
      });
      for (const leak of [other, theirs, '/Users/', 'widgets-card', 'failed:'])
        expect(byName).not.toContain(leak);
      expect(JSON.parse(await ok('report', '--json', '--project', mine))).toEqual(
        JSON.parse(byName),
      );
      expect(JSON.parse(await ok('report', '--json', '--project', 'idle'))).toMatchObject({
        project: { id: idle },
        report: null,
      });
      expect(await refused('--json', '--project', 'absent')).toContain('No project absent');

      expect(await ok('report')).toBe(`# ${other}\n`);
      calls.length = 0;
      await ok('report', '--save', '--until', '2026-12-13');
      expect(calls).toEqual(['GET /night-report?until=2026-12-13&save=true']);

      reportStatus = 500;
      expect(await refused(...scoped)).toContain('500');
    } finally {
      server.close();
      rmSync(appDir, { recursive: true });
    }
  });

  // Value: protects=a name the CLI lacks fails loudly; fails_when=an Object property name such as
  // `constructor` runs and exits 0, or unknown help exits 0; why_new=escaped bug: the registry lookup
  // accepted inherited names; no_claim=a known command's own argument errors.
  it('refuses unknown commands, inherited object names included, with exit code 2', async () => {
    for (const name of ['nope', 'constructor', 'toString', '__proto__']) {
      for (const args of [[name], ['help', name], [name, '--help']]) {
        const ran = await cli(...args);
        expect({ args, code: ran.code, stdout: ran.stdout }).toEqual({ args, code: 2, stdout: '' });
        expect(ran.stderr).toContain(`Unknown command "${name}"`);
      }
    }
    const bare = await cli();
    expect(bare.code).toBe(2);
    expect(bare.stderr).toContain('usage: node tendb.mjs ');
  });
});
