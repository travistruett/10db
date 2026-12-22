import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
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

/**
 * The built CLI with `userHome` as its HOME, run from an empty folder; never synchronous, which would stop
 * a server here answering.
 */
function cliIn(userHome: string) {
  const cli = async (...args: string[]) => {
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [join(skill, 'tendb.mjs'), ...args],
        { cwd: empty, env: { HOME: userHome, PATH: process.env['PATH'] } },
      );
      return { code: 0, stdout, stderr };
    } catch (e) {
      return z.object({ code: z.number(), stdout: z.string(), stderr: z.string() }).parse(e);
    }
  };
  const ok = async (...args: string[]): Promise<string> => {
    const ran = await cli(...args);
    expect(ran.stderr).toBe('');
    expect(ran.code).toBe(0);
    return ran.stdout;
  };
  return { cli, ok };
}

/** The CLI where no app has ever run. */
const { cli, ok } = cliIn(home);

const listing = async (...args: string[]) => Listing.parse(JSON.parse(await ok(...args)));

/**
 * The running app, faked: its `daemon.json` and token in a HOME of its own, `answer` saying what each
 * request gets, and every request kept in `calls`. Only its own `cli` and `ok` run against it.
 */
async function fakeApp(answer: (call: string, response: ServerResponse) => void) {
  const calls: { url: string; body: string }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      const url = `${request.method ?? ''} ${request.url ?? ''}`;
      calls.push({ url, body });
      answer(url, response);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = z.object({ port: z.number() }).parse(server.address());
  const appHome = mkdtempSync(join(root, 'app-'));
  const appDir = appDirIn(appHome);
  mkdirSync(appDir, { recursive: true });
  writeFileSync(join(appDir, 'daemon.json'), JSON.stringify({ port: address.port }));
  writeFileSync(join(appDir, AGENT_SKILL_TOKEN_FILE), 'fictional-token');
  return {
    ...cliIn(appHome),
    calls,
    close() {
      server.close();
      rmSync(appHome, { recursive: true });
    },
  };
}

/** A project as `GET /projects` answers it, as far as the CLI reads one. */
const projectRow = (id: string, name: string) => ({
  id,
  name,
  repoPath: `/Users/someone/${name}`,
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
});

// Each CLI call is a process of its own, which a loaded runner spawns slowly.
describe('10db-task discovery, bundled, with no app, project or token', { timeout: 60_000 }, () => {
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
        'pages <projectId|name> [--file <path>]... [--route <route>]... [--preview [--area <name>]... | --preview --task <taskId>] [--propose <page.json>] [--expect <digest>]',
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
    for (const flag of [
      '--file <path>',
      '--route <route>',
      '--preview',
      '--area <name>',
      '--task <taskId>',
      '--propose <page.json>',
    ])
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

  // Value: protects=each fake app's requests and files are its own; fails_when=two fake apps share a port,
  // token or cleanup folder; why_new=escaped bug: a timed-out test's cleanup removed the next test's app in
  // CI; no_claim=a timed-out test's processes stop.
  it("keeps a fake app that runs late out of the next one's calls and files", async () => {
    const answer = (_call: string, response: ServerResponse) => {
      response.end(JSON.stringify({ id: 'inb_1', title: 'Which?' }));
    };
    const late = await fakeApp(answer);
    const next = await fakeApp(answer);
    try {
      await late.ok('answer', 'inb_1', 'Late');
      expect(next.calls).toEqual([]);
      expect(late.calls).toHaveLength(1);
      late.close();
      await next.ok('answer', 'inb_1', 'Next');
      expect(next.calls).toHaveLength(1);
    } finally {
      next.close();
    }
  });

  // Value: protects=asking for help never performs the action asked about; fails_when=--help reaches the
  // app, or a free-text note that only mentions it is taken for a request for help; why_new=permissions: help
  // on start, create, answer or retry must not spend or write; no_claim=every command was tried.
  it('calls nothing when asked for help on an action, and keeps a note that mentions it', async () => {
    const app = await fakeApp((_call, response) => {
      response.end(JSON.stringify({ id: 'inb_1', title: 'Which?' }));
    });
    const { calls, cli, ok } = app;
    // A well-formed id, so a retry that isn't taken for help gets as far as the app.
    const run = 'ws_01a00000-0000-7000-8000-000000000001';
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
      app.close();
    }
  });

  // Value: protects=an unsupported or mistyped argument never starts, ships, abandons or writes;
  // fails_when=the bundled CLI sends any request for an unsupported, duplicate, missing or extra argument, or
  // stops sending a valid call; why_new=escaped bug and permissions core: --dry-run on
  // start/ship/abandon/retry/answer performed the action; no_claim=the daemon's handling of valid calls.
  it('refuses an argument a mutating command does not take before anything is sent', async () => {
    const task = 'tsk_01a00000-0000-7000-8000-000000000001';
    const batch = 'bat_01a00000-0000-7000-8000-000000000001';
    const run = 'ws_01a00000-0000-7000-8000-000000000001';
    const project = 'prj_01a00000-0000-7000-8000-000000000001';
    const decision = 'dec_01a00000-0000-7000-8000-000000000001';
    const input = (name: string, content: unknown): string => {
      const path = join(root, name);
      writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
      return path;
    };
    const draft = input('draft.json', {
      title: 'A task',
      why: 'It matters.',
      acceptanceCriteria: ['It works.'],
    });
    const first = input('first.txt', 'one');
    const second = input('second.txt', 'two');
    const manifest = input('manifest.json', { suites: [], gaps: [] });
    const evals = {
      commit: null,
      assessedAt: null,
      assessment: { state: 'idle', reason: null },
      suites: [],
      unlinked: [],
      gaps: null,
      callSites: [],
      drift: null,
    };
    const app = await fakeApp((call, response) => {
      const reads: Record<string, unknown> = {
        'GET /projects': [projectRow(project, 'widgets')],
        [`GET /projects/${project}/tasks`]: [],
        'GET /kinds': [],
        [`PUT /projects/${project}/evals/manifest`]: { ok: true, evals },
      };
      // Every action is answered by one object holding what each command reads back.
      const acted = { id: run, title: 'A thing', taskId: task, taskTitle: 'A task' };
      const rest = { projectId: project, state: 'queued', name: 'file', size: 3, description: 'x' };
      response.end(JSON.stringify(reads[call] ?? { ...acted, ...rest }));
    });
    const { cli, ok } = app;
    try {
      const invalid = [
        ['start', task, '--dry-run'],
        ['start', task, 'extra'],
        ['start', task, '--version'],
        ['next', task, '--json'],
        ['hold', task, '--unknown'],
        ['ship', batch, '--dry-run'],
        ['abandon', batch, '--dry-run'],
        ['cancel', run, '--dry-run'],
        ['close', task, '--release-dependents', '--release-dependents'],
        ['remove', task, '--release-dependents', '--release-dependents'],
        ['move', task, 'state', 'extra'],
        ['join', task, batch, '--dry-run'],
        ['answer', 'inb_1', '--dry-run'],
        ['answer', 'inb_1', 'Keep', '--dry-run'],
        ['answer', 'inb_1', 'Keep', '--', 'note'],
        ['answer', 'inb_1'],
        ['retry', run, '--dry-run'],
        ['retry', run, '---dry-run'],
        ['create', project, draft, '--attach', first, '--dryrun'],
        ['create', project, draft, '--attach'],
        ['create', project, draft, '--dry-run', '--dry-run'],
        ['create', project, draft, 'extra'],
        ['create', project],
        ['edit', task, '--attach', first, '--force'],
        ['edit', task, '--attach', '--dry-run'],
        ['edit', task, draft, 'extra', '--attach', first],
        ['goal', project, first, '--dryrun'],
        ['plan-import', project, first, '--dryrun'],
        ['decision', project, first, '--dryrun'],
        ['principle', project, first, '--dryrun'],
        ['supersede', decision, first, '--dryrun'],
        ['hazards', project, first, '--dryrun'],
        ['quarantine', project, '3', 'extra'],
        ['evals', project, manifest, '--dry-run'],
        ['eval-run', project, 'suite', '--cap', '1', '--cap', '2'],
        ['report', '--save', '--dry-run'],
        ['report', '--save', '--since', '-n'],
      ];
      const wrong = [];
      for (const args of invalid) {
        const before = app.calls.length;
        const ran = await cli(...args);
        const sent = app.calls.slice(before).map((c) => c.url);
        const refused = ran.code === 1 && ran.stdout === '' && ran.stderr.includes('usage: ');
        if (!refused || sent.length > 0)
          wrong.push({ args: args.join(' '), code: ran.code, sent, stderr: ran.stderr });
      }
      expect(wrong).toEqual([]);

      const sentBy = async (...args: string[]) => {
        app.calls.length = 0;
        await ok(...args);
        return app.calls.map((c) => c.url);
      };
      expect(await sentBy('start', task)).toEqual([`POST /tasks/${task}/start`]);
      expect(await sentBy('ship', batch)).toEqual([`POST /batches/${batch}/ship`]);
      expect(
        await sentBy('create', project, draft, '--attach', first, '--dry-run', '--attach', second),
      ).toEqual(['GET /projects', `GET /projects/${project}/tasks`, 'GET /kinds']);
      expect(await sentBy('edit', task, '--attach', first, '--attach', second)).toEqual([
        `POST /tasks/${task}/attachments?name=first.txt`,
        `POST /tasks/${task}/attachments?name=second.txt`,
      ]);
      // A flag inside one argument is prose, not an option.
      await sentBy('answer', 'inb_1', 'Keep', 'explain --dry-run later');
      expect(app.calls).toEqual([
        {
          url: 'POST /inbox/inb_1/answer',
          body: '{"choice":"Keep","note":"explain --dry-run later"}',
        },
      ]);
      await sentBy('retry', run, 'the fix for --dry-run landed');
      expect(app.calls).toEqual([
        {
          url: `POST /workstreams/${run}/retry`,
          body: '{"note":"the fix for --dry-run landed"}',
        },
      ]);
      expect(await sentBy('evals', project, manifest)).toEqual([
        `PUT /projects/${project}/evals/manifest`,
      ]);
    } finally {
      app.close();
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
      settingsChanged: [],
      accounts: [],
      reviewRounds: { tasks: 0, rows: [], raised: [] },
      stoppedRuns: {
        since: '2026-12-01T00:00:00.000Z',
        stopped: 0,
        finishedFirstTry: 0,
        finishedLater: 0,
        couldNotFinish: 0,
        oldestUnfinishedAt: null,
        takenOver: 0,
        going: 0,
        sessions: 0,
        minutes: 0,
        tasksFinished: 0,
        decisions: 0,
      },
      constraint: `${other} is at its cap`,
      notes: [],
      markdown: `# ${other}`,
      path: null,
    };
    const projects = [
      projectRow(mine, 'widgets'),
      projectRow(theirs, other),
      projectRow(idle, 'idle'),
    ];
    let reportStatus = 200;
    const app = await fakeApp((call, response) => {
      if (call === 'GET /projects') response.end(JSON.stringify(projects));
      else {
        response.statusCode = reportStatus;
        response.end(JSON.stringify(report));
      }
    });
    const { cli, ok } = app;
    const sent = () => app.calls.map((c) => c.url);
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
      expect(sent()).toEqual([]);

      const byName = await ok('report', ...scoped, '--since', '2026-12-12');
      expect(sent()).toEqual(['GET /projects', 'GET /night-report?since=2026-12-12']);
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
      app.calls.length = 0;
      await ok('report', '--save', '--until', '2026-12-13');
      expect(sent()).toEqual(['GET /night-report?until=2026-12-13&save=true']);

      reportStatus = 500;
      expect(await refused(...scoped)).toContain('500');
    } finally {
      app.close();
    }
  });

  // Value: protects=a script reads a run's latest review findings and how far they still stand;
  // fails_when=a filed, sent-back or replaced rejection reads as current, absent findings read as none,
  // session or summary data is printed, or a bad line calls the app; why_new=core pure rule table over
  // retry and send-back evidence; no_claim=the daemon records results as these fixtures do.
  it("reads a run's latest review and whether it still stands, with one GET", async () => {
    const run = 'ws_01a00000-0000-7000-8000-000000000001';
    const at = (hour: number) => `2026-12-13T0${String(hour)}:00:00.000Z`;
    const hidden = { sessionId: 'HIDDEN-session', summary: 'HIDDEN-summary' };
    const blocker = {
      blocking: true,
      location: 'src/import.ts:12',
      text: 'Drops rows; see /Users/someone/notes/private.md',
      earlier: null,
    };
    const nit = { blocking: false, text: 'Rename it' };
    const rejected = {
      ...hidden,
      verdict: 'reject',
      at: at(3),
      head: 'abc123',
      findings: [blocker],
    };
    const stepOf = (role: string, status: string, startedAt: string | null, more: object = {}) => ({
      role,
      status,
      startedAt,
      model: 'HIDDEN-model',
      reason: 'HIDDEN-reason',
      providerSessionId: 'HIDDEN-provider',
      report: { ...hidden, at: at(2) },
      result: null,
      earlier: [],
      ...more,
    });
    const built = stepOf('implement', 'done', at(1), {
      result: { ...hidden, verdict: null, at: at(2) },
    });
    let body: object = {};
    const app = await fakeApp((_call, response) => {
      response.end(JSON.stringify(body));
    });
    const { cli, ok } = app;
    const runWith = (...steps: object[]) => ({
      id: run,
      state: 'RUNNING',
      taskId: 'tsk_1',
      taskTitle: 'Fix import',
      projectId: 'prj_1',
      stepIndex: steps.length - 1,
      steps,
      failureReason: 'HIDDEN-note',
      nextAction: { kind: 'fix', note: 'HIDDEN-next' },
    });
    const reviewOf = async (...steps: object[]) => {
      body = runWith(...steps);
      const out = await ok('workstream', run, '--review');
      expect(out).not.toContain('HIDDEN');
      expect(out).not.toContain('/Users/');
      return z.object({ review: z.unknown() }).parse(JSON.parse(out)).review;
    };
    try {
      expect(await reviewOf(built, stepOf('review', 'running', at(2)))).toBeNull();

      const failed = stepOf('review', 'failed', at(2), { result: rejected });
      expect(await reviewOf(built, failed)).toEqual({
        step: { number: 2, role: 'review', status: 'failed' },
        verdict: 'reject',
        recordedAt: at(3),
        head: 'abc123',
        standing: 'current',
        findings: [
          {
            number: 1,
            blocking: true,
            location: 'src/import.ts:12',
            text: 'Drops rows; see <local path>',
          },
        ],
        followUps: null,
      });

      const approved = { ...hidden, verdict: 'approve', at: at(3) };
      for (const [findings, shown] of [
        [undefined, null],
        [[], []],
        [[nit], [{ number: 1, blocking: false, location: null, text: 'Rename it' }]],
      ]) {
        const result = { ...approved, findings };
        expect(await reviewOf(built, stepOf('review', 'done', at(2), { result }))).toMatchObject({
          verdict: 'approve',
          head: null,
          standing: 'current',
          findings: shown,
        });
      }

      const followUps = [{ taskId: 'tsk_2', title: 'Keep every row' }];
      const filed = { ...rejected, followUps };
      expect(
        await reviewOf(built, stepOf('review', 'done', at(2), { result: filed })),
      ).toMatchObject({ verdict: 'reject', standing: 'filed_as_follow_ups', followUps });

      // Sent back, or retried after failing: the rejection stays on its step while the build reruns.
      const rebuilding = stepOf('implement', 'running', at(4));
      expect(
        await reviewOf(rebuilding, stepOf('review', 'pending', at(2), { result: rejected })),
      ).toMatchObject({ standing: 'sent_back' });
      // A failed final gate reruns the build under an approval.
      expect(
        await reviewOf(rebuilding, stepOf('review', 'done', at(2), { result: approved })),
      ).toMatchObject({ standing: 'sent_back' });

      // The review runs again with no result yet; one that keeps its old result started after it.
      const older = { ...rejected, at: at(2), head: 'older' };
      for (const kept of [{ earlier: [older, rejected] }, { result: rejected }]) {
        expect(await reviewOf(built, stepOf('review', 'running', at(5), kept))).toMatchObject({
          recordedAt: at(3),
          head: 'abc123',
          standing: 'superseded',
        });
      }

      // The run went on past a rejection without filing it here.
      const shipped = { followUpTaskId: 'tsk_3', followUpTitle: 'Open findings' };
      for (const passed of [
        stepOf('review', 'done', at(2), { result: rejected }),
        stepOf('review', 'failed', at(2), { result: rejected, shippedAtLimit: shipped }),
      ]) {
        expect(await reviewOf(built, passed)).toMatchObject({ standing: 'moved_past' });
      }

      // The newest verdict of any reviewing step, not the current step's.
      expect(
        await reviewOf(
          built,
          stepOf('review', 'done', at(2), { result: rejected }),
          stepOf('qa', 'done', at(3), { result: { ...approved, at: at(4) } }),
        ),
      ).toMatchObject({ step: { number: 3, role: 'qa' }, verdict: 'approve' });

      body = runWith(built, failed);
      app.calls.length = 0;
      const whole: unknown = JSON.parse(await ok('workstream', run, '--review'));
      expect(whole).toMatchObject({
        workstream: {
          id: run,
          state: 'RUNNING',
          task: { id: 'tsk_1', title: 'Fix import' },
          projectId: 'prj_1',
          batchId: null,
          attempt: 1,
          step: { number: 2, of: 2, role: 'review', status: 'failed' },
        },
      });
      expect(Object.keys(z.record(z.string(), z.unknown()).parse(whole))).toEqual([
        'limits',
        'workstream',
        'review',
      ]);
      const plain = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(await ok('workstream', run)));
      expect(Object.keys(plain)).toEqual([
        'id',
        'state',
        'task',
        'projectId',
        'batchId',
        'attempt',
        'step',
        'failure',
        'waiting',
        'notice',
        'pausedUntil',
        'lastActivityAt',
      ]);
      const get = { url: `GET /workstreams/${run}`, body: '' };
      expect(app.calls).toEqual([get, get]);

      app.calls.length = 0;
      for (const args of [
        [run, '--reviews'],
        [run, '--review', '--review'],
        [run, '--review', 'extra'],
        [run, 'extra'],
        ['--review'],
        ['--review', run],
        [run, '--waits'],
        [run, '--wait', '--wait'],
        [run, '--wait', '--review'],
        [run, '--review', '--wait'],
        [run, '--wait', 'extra'],
        ['--wait'],
        ['--wait', run],
        ['ws_1', '--wait'],
        [run.toUpperCase(), '--wait'],
        [run, '--implementations'],
        [run, '--implementation', '--implementation'],
        [run, '--implementation', '--wait'],
        [run, '--review', '--implementation'],
        [run, '--implementation', 'extra'],
        ['--implementation'],
        ['--implementation', run],
        ['ws_1', '--implementation'],
        [run, '--review-notes'],
        [run, '--review-note', '--review-note'],
        [run, '--review-note', '--review'],
        [run, '--review', '--review-note'],
        [run, '--review-note', 'extra'],
        ['--review-note', run],
        ['ws_1', '--review-note'],
      ]) {
        const ran = await cli('workstream', ...args);
        expect({ args, code: ran.code, stdout: ran.stdout }).toEqual({ args, code: 1, stdout: '' });
        expect(ran.stderr).toContain(
          'usage: workstream <workstreamId> [--review | --wait | --implementation | --review-note]',
        );
      }
      const help = await ok('help', 'workstream');
      expect(help).toContain(
        'usage: node tendb.mjs workstream <workstreamId> [--review | --wait | --implementation | --review-note]\n',
      );
      const flags = ['--review', '--wait', '--implementation', '--review-note'];
      for (const flag of flags) expect(help).toContain(flag);
      for (const flag of flags)
        expect(readFileSync(join(skill, 'SKILL.md'), 'utf8')).toContain(
          `workstream <workstreamId> ${flag}`,
        );
      expect(app.calls).toEqual([]);
    } finally {
      app.close();
    }
  });

  // Value: protects=a paid eval bills the project the caller named by ID; fails_when=eval-run takes a name,
  // a shared or ID-shaped name picks a project by listing order, or a refused preview or raised cap still
  // starts; why_new=escaped bug: `eval-run same suite` started the first of two projects named same;
  // no_claim=the daemon's own preview and cap checks.
  it('starts a paid eval only for an exact project ID, and reads a name only one project has', async () => {
    const idOf = (n: number) => `prj_01a00000-0000-7000-8000-00000000000${String(n)}`;
    const first = idOf(1);
    const second = idOf(2);
    const solo = idOf(3);
    const shadow = idOf(4);
    const impostor = idOf(5);
    const stale = idOf(9);
    const rowOf = (id: string, name: string, folder: string) => ({
      ...projectRow(id, name),
      repoPath: `/Users/someone/${folder}`,
      appUrl: null,
    });
    // `shadow` is named as solo's ID, and `impostor` as the ID of a project that is gone.
    const projects = [
      rowOf(first, 'same', 'one'),
      rowOf(second, 'same', 'two'),
      rowOf(shadow, solo, 'shadow'),
      rowOf(solo, 'solo', 'solo'),
      rowOf(impostor, stale, 'impostor'),
    ];
    let refusal: string | null = null;
    const app = await fakeApp((call, response) => {
      const projectId = /\/projects\/([^/]+)\//.exec(call)?.[1];
      const answers: [RegExp, () => unknown][] = [
        [/^GET \/projects$/, () => projects],
        [
          /\/suite\/live$/,
          () => ({
            suiteKey: 'suite',
            suiteLabel: null,
            command: 'true',
            stopCommand: null,
            docker: false,
            hosts: [],
            envFiles: [],
            loopback: false,
            loopbackAsked: false,
            timeoutMinutes: 10,
            models: null,
            lastRunCostUsd: null,
            previewHash: `hash-of-${projectId ?? ''}`,
            refusal,
            running: null,
          }),
        ],
        [
          /\/live\/billing$/,
          () => ({
            accounts: [],
            provider: null,
            keyEnv: null,
            keyFile: null,
            payKinds: [],
            accountId: null,
            estimateUsd: 1,
            defaultCapUsd: 5,
            keyLimitUsd: null,
            keyLimitRemainingUsd: null,
          }),
        ],
        [
          /^POST .*\/live\/runs$/,
          () => ({
            id: 'elr_01a00000-0000-7000-8000-000000000001',
            projectId,
            suiteKey: 'suite',
            state: 'running',
            startedAt: '2026-12-13T00:00:00.000Z',
            endedAt: null,
            exitCode: null,
            tail: '',
            costShownUsd: null,
            stopRan: false,
            stopping: false,
            accountId: null,
            accountLabel: 'Fictional',
            spend: 'live',
            capUsd: 5,
            spentUsd: null,
          }),
        ],
        [/\/live\/runs$/, () => []],
      ];
      response.end(JSON.stringify(answers.find(([route]) => route.test(call))?.[1]() ?? []));
    });
    const sent = () => app.calls.map((c) => c.url);
    const run = async (...args: string[]) => {
      app.calls.length = 0;
      return app.cli(...args);
    };
    /** Refused after the one listing, so nothing reached a project; what it said. */
    const refused = async (...args: string[]) => {
      const ran = await run(...args);
      expect({ args, code: ran.code, stdout: ran.stdout, sent: sent() }).toEqual({
        args,
        code: 1,
        stdout: '',
        sent: ['GET /projects'],
      });
      return ran.stderr;
    };
    const live = `/projects/${second}/evals/suite/live`;
    try {
      // A shared name, a unique one and a stale ID that is now a name: none starts a paid run.
      for (const listing of ['as listed', 'reversed']) {
        for (const ref of ['same', 'solo', stale]) {
          const said = await refused('eval-run', ref, 'suite');
          expect({ listing, ref, named: said.includes(second) }).toMatchObject({ named: true });
        }
        projects.reverse();
      }

      expect((await run('eval-run', second, 'suite')).code).toBe(0);
      expect(sent()).toEqual([
        'GET /projects',
        `GET ${live}`,
        `GET ${live}/billing`,
        `POST ${live}/runs`,
      ]);
      expect(app.calls.at(-1)?.body).toBe(JSON.stringify({ previewHash: `hash-of-${second}` }));

      expect((await run('eval-run', second, 'suite', '--cap', '6')).code).toBe(1);
      expect(sent()).toEqual(['GET /projects', `GET ${live}`, `GET ${live}/billing`]);
      refusal = 'busy';
      expect((await run('eval-run', second, 'suite')).code).toBe(1);
      expect(sent()).toEqual(['GET /projects', `GET ${live}`]);

      // Reads take names, but never pick between two, nor read an ID that is gone as a name.
      for (const read of [
        'eval-runs',
        'batches',
        'goals',
        'project',
        'overview',
        'pages',
        'inbox --project',
        'workstreams --project',
      ]) {
        const words = read.split(' ');
        const shared = await refused(...words, 'same');
        expect(shared).toContain(first);
        expect(shared).toContain(second);
        expect(await refused(...words, stale)).toContain(`No project ${stale}`);
      }
      for (const [ref, id] of [
        [solo, solo],
        ['solo', solo],
        [second, second],
      ] as const) {
        expect((await run('eval-runs', ref)).code).toBe(0);
        expect(sent()).toEqual(['GET /projects', `GET /projects/${id}/evals/live/runs`]);
      }
    } finally {
      app.close();
    }
  });

  // Value: protects=an unattended harness reads tasks only of the one project its folder is; fails_when=a
  // strict context reads another project, picks between two or prints on a refusal, or a mistyped read line
  // calls the app; why_new=permissions core and escaped bug: --cdw, a bare --cwd and extra words silently
  // read every project; no_claim=the daemon's own answers.
  it('reads only the one project a strict context matches, and refuses a mistyped read line', async () => {
    const base = mkdtempSync(join(root, 'repos-'));
    const env = { ...process.env, HOME: home };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, { cwd, env, stdio: 'ignore' });
    const repoAt = (...parts: string[]): string => {
      const path = join(base, ...parts);
      mkdirSync(path, { recursive: true });
      git(path, 'init', '-q', '-b', 'main');
      for (const [key, value] of [
        ['maintenance.auto', 'false'],
        ['gc.auto', '0'],
        ['user.name', 'Fictional'],
        ['user.email', 'fictional@example.invalid'],
      ] as const)
        git(path, 'config', key, value);
      git(path, 'commit', '-q', '--allow-empty', '-m', 'start');
      return path;
    };
    const widgets = repoAt('widgets');
    const gadgets = repoAt('gadgets');
    const nested = repoAt('widgets', 'vendor', 'nested');
    mkdirSync(join(widgets, 'src'));
    writeFileSync(join(widgets, 'src', 'file.ts'), '');
    symlinkSync(join(widgets, 'src'), join(base, 'link'));
    git(widgets, 'worktree', 'add', '-q', '-b', 'side', join(base, 'worktree'));
    mkdirSync(join(base, 'unmatched'));

    const idOf = (n: number) => `prj_01a00000-0000-7000-8000-00000000000${String(n)}`;
    const projectAt = (id: string, name: string, repoPath: string) => ({
      ...projectRow(id, name),
      repoPath,
    });
    const mine = projectAt(idOf(1), 'widgets', widgets);
    const theirs = projectAt(idOf(2), 'gadgets', gadgets);
    let projects: unknown = [mine, theirs];
    const app = await fakeApp((call, response) => {
      if (call === 'GET /projects') response.end(JSON.stringify(projects));
      else if (call.endsWith('/goals')) response.end(JSON.stringify({ goals: [] }));
      else if (call === 'GET /agent-skill') response.end('{"version":null,"appCommit":null}');
      else response.end('[]');
    });
    const { cli, ok } = app;
    const sent = () => app.calls.map((c) => c.url);
    const Context = z.looseObject({
      matched: z.number(),
      projects: z.array(z.looseObject({ id: z.string() })),
    });
    const read = async (...args: string[]) => {
      app.calls.length = 0;
      const out = Context.parse(JSON.parse(await ok('context', ...args)));
      return { matched: out.matched, ids: out.projects.map((p) => p.id), sent: sent() };
    };
    const only = (id: string) => ({
      matched: 1,
      ids: [id],
      sent: [
        'GET /projects',
        'GET /kinds',
        'GET /agent-skill',
        `GET /projects/${id}/goals`,
        `GET /projects/${id}/tasks`,
      ],
    });
    /** A strict refusal: fixed words, no payload and nothing read but the project list. */
    const refused = async (dir: string) => {
      app.calls.length = 0;
      const ran = await cli('context', '--require-match', '--cwd', dir);
      expect({ dir, code: ran.code, stdout: ran.stdout, sent: sent() }).toEqual({
        dir,
        code: 1,
        stdout: '',
        sent: ['GET /projects'],
      });
      for (const leak of ['widgets', 'gadgets', 'nested', 'secret', 'prj_', base])
        expect(ran.stderr).not.toContain(leak);
      return ran.stderr;
    };
    try {
      for (const dir of [
        widgets,
        join(widgets, 'src'),
        join(base, 'link'),
        join(base, 'worktree'),
      ]) {
        expect(await read('--cwd', dir, '--require-match')).toEqual(only(mine.id));
        expect(await read('--require-match', '--cwd', dir)).toEqual(only(mine.id));
      }

      // The example the installed guide gives, run as it reads with a real folder.
      const guide = readFileSync(join(skill, 'SKILL.md'), 'utf8');
      const example = /^node \$T (context --cwd <dir> --require-match)\b/m.exec(guide)?.[1];
      expect(example).toBeDefined();
      app.calls.length = 0;
      await ok(...(example ?? '').split(' ').map((word) => (word === '<dir>' ? widgets : word)));
      expect(sent()).toEqual(only(mine.id).sent);
      expect(await ok('help', 'context')).toContain(
        'usage: node tendb.mjs context [--cwd <dir>] [--require-match]\n',
      );

      const unmatched = join(base, 'unmatched');
      for (const dir of [unmatched, join(widgets, 'absent'), join(widgets, 'src', 'file.ts')])
        await refused(dir);
      // A project inside another's folder: two match, and neither is chosen, whichever is listed first.
      const inner = projectAt(idOf(3), 'nested', nested);
      for (const [listed, dir] of [
        [[mine, inner], nested],
        [[inner, mine], nested],
        [[mine, projectAt(idOf(4), 'secret', widgets)], widgets],
      ] as const) {
        projects = listed;
        await refused(dir);
      }
      for (const listed of [
        [{ ...mine, id: 'secret' }, theirs],
        [{ ...mine, id: 7 }],
        { secret: widgets },
      ]) {
        projects = listed;
        await refused(widgets);
      }

      // Without the flag, discovery still lists every project for a folder that is none of them.
      projects = [mine, theirs];
      expect(await read('--cwd', unmatched)).toMatchObject({
        matched: 0,
        ids: [mine.id, theirs.id],
      });
      expect(await read('--cwd', widgets)).toEqual(only(mine.id));

      app.calls.length = 0;
      const wrong = [];
      for (const args of [
        ['context', '--cdw', widgets],
        ['context', '--cwd'],
        ['context', '--cwd', ''],
        ['context', '--cwd', '--require-match'],
        ['context', '--cwd', widgets, '--cwd', gadgets],
        ['context', '--require-match', '--require-match'],
        ['context', widgets],
        ['context', '--require-match', 'extra'],
        ['batches'],
        ['batches', ''],
        ['batches', '--json'],
        ['batches', 'widgets', '--json'],
        ['batches', 'widgets', 'extra'],
        ['goals'],
        ['goals', '--json'],
        ['goals', 'widgets', ''],
        ['goals', 'widgets', '--json'],
        ['goals', 'widgets', 'goal_1', 'extra'],
        ['workstreams', '--all', '--all'],
        ['workstreams', '--project', 'widgets', '--project', 'gadgets'],
        ['workstreams', '--project'],
        ['workstreams', '--project', ''],
        ['workstreams', '--project', '--all'],
        ['workstreams', '--project', '-x'],
        ['workstreams', 'extra'],
      ]) {
        const ran = await cli(...args);
        const usage = `usage: ${args[0] ?? ''} `;
        if (ran.code !== 1 || ran.stdout !== '' || !ran.stderr.startsWith(usage))
          wrong.push({ args: args.join(' '), code: ran.code, stderr: ran.stderr });
      }
      expect(wrong).toEqual([]);
      expect(sent()).toEqual([]);

      for (const args of [
        ['workstreams', '--all', '--project', 'widgets'],
        ['workstreams', '--project', 'widgets', '--all'],
        ['batches', 'widgets'],
        ['goals', 'widgets'],
      ])
        await ok(...args);
    } finally {
      app.close();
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
