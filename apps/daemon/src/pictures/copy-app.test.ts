import { CopyId, mintId } from '@10db/contracts';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { waitForAsync } from '../../test/fixtures';
import { silentLogger } from '../log';
import { appAnswers, freePort } from '../preview';
import { copyAppPort } from '../sandbox';
import { createGateRunner, type GateResult } from '../verify';
import { printedAddress, runCopyApp } from './copy-app';
import { servesAlone } from './foreground-server';

const DAEMON_PORT = 7420;

describe('printedAddress', () => {
  it.each([
    [
      'the last line',
      'starting backend\nhttp://localhost:9100\nhttp://localhost:9101\n',
      'http://localhost:9101',
    ],
    [
      'a line with spaces round it',
      'ready\n  http://127.0.0.1:9100  \n\n',
      'http://127.0.0.1:9100',
    ],
    ['an address that is not last', 'http://localhost:9100\nready', null],
    ['a path', '/people', null],
    ['another host', 'http://elsewhere.example:9100', null],
    ['a trailing slash', 'starting\nhttp://127.0.0.1:9100/\n', 'http://127.0.0.1:9100'],
    ['an address with a path', 'http://localhost:9100/people', null],
    ['nothing', '\n\n', null],
  ])('reads %s', (_case, output, expected) => {
    expect(printedAddress(output)).toBe(expected);
  });
});

describe('runCopyApp', () => {
  const copyId = CopyId.parse('abc123abc123');
  const told = `http://127.0.0.1:${String(copyAppPort(copyId))}`;
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const run = (
    printed: string,
    ownApp = 'http://localhost:3000',
    silent = 0,
    ended: Partial<GateResult> = {},
  ) => {
    const dataDir = mkdtempSync(join(tmpdir(), '10db-copy-app-'));
    dirs.push(dataDir);
    const asked: string[] = [];
    const result = runCopyApp(
      {
        // The child-process boundary: the command's run prints what it is told to.
        gate: {
          run: (request) => {
            writeFileSync(request.logPath, printed);
            return Promise.resolve({
              exitCode: 0,
              timedOut: false,
              aborted: false,
              tail: printed,
              durationMs: 1,
              logPath: request.logPath,
              blockedHosts: [],
              ...ended,
            });
          },
        },
        camera: { signIn: () => Promise.reject(new Error('nothing signs in')) },
        dataDir,
        now: () => 1,
        sessionEnv: () => ({}),
        rules: () => [],
        checkouts: () => [],
        answers: (url) => {
          asked.push(url);
          return Promise.resolve(asked.length > silent);
        },
        listeners: () => Promise.resolve([]),
        stacks: {
          containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
          stackOnPort: () => Promise.resolve([]),
        },
        copyName: () => null,
        statusAt: () => Promise.resolve(200),
      },
      {
        id: mintId('Project'),
        repoPath: dataDir,
        sandboxLoopback: false,
        sandboxDocker: false,
        appUrl: ownApp,
        devLoginCommand: null,
        appStartCommand: 'make up',
        copiesRunApp: true,
      },
      { copyId, folder: dataDir, appUrl: null },
      DAEMON_PORT,
      new AbortController().signal,
    );
    return { result, asked };
  };

  it('serves at the address it was told when the command printed none', async () => {
    const { result, asked } = run('Container web  Started\n');
    expect(await result).toMatchObject({ ok: true, appUrl: told });
    expect(asked).toEqual([told]);
  });

  it('is up once the address the command printed answers, not when it was printed', async () => {
    const own = 'http://127.0.0.1:9100';
    const { result, asked } = run(`starting\n${own}\n`, undefined, 1);
    expect(await result).toMatchObject({ ok: true, appUrl: own });
    expect(asked).toEqual([own, own]);
  });

  it.each([
    ["the project's own app", 'http://localhost:3000'],
    ["the daemon's port", `http://localhost:${String(DAEMON_PORT)}`],
  ])('refuses a command that names %s', async (_case, line) => {
    const { result } = run(`ready\n${line}\n`);
    expect(await result).toMatchObject({ ok: false });
  });

  // A pass was once sent to setup on a start command's timeout.
  it('says a run that ran out of time did, with the line it was on', async () => {
    const { result } = run('migrating\nrebuilding the template database\n', undefined, 0, {
      exitCode: 1,
      durationMs: 1_200_000,
      timedOut: true,
    });
    expect(await result).toMatchObject({
      ok: false,
      timedOut: true,
      problem: expect.stringContaining(
        'ran out of time after 20 minutes while: rebuilding the template database',
      ) as string,
    });
  });
});

describe('servesAlone', () => {
  // A drafted Vite command under the sandbox, as `ps` listed it: pnpm keeps a helper beside what it runs.
  const PORT = 57162;
  const HELPER_LINES = [
    "sh -c trap '' INT TERM HUP",
    'unset TMOUT',
    "groups=' '",
    'while read -r line; do',
    '  group=${line#?}',
    '  case $line in',
    '    +*) groups="$groups$group " ;;',
    '    -*)',
    '      case $groups in',
    '        *" $group "*) groups="${groups%% "$group" *} ${groups#* "$group" }" ;;',
    '      esac',
    '      ;;',
    '  esac',
    'done',
    'for group in $groups; do kill -9 -"$group"; done',
  ];
  const HELPER = HELPER_LINES.join(String.raw`\012`);
  const SHORTER_HELPER = HELPER_LINES.toSpliced(1, 1).join(String.raw`\012`);
  const row = (pid: number, ppid: number, pgid: number, comm: string) => ({
    pid,
    ppid,
    pgid,
    startedAt: 'Wed Dec 30 15:21:07 2026',
    comm,
  });
  const treeUnder = (runner: string) => [
    row(24333, 24330, 24330, '/bin/bash'),
    row(24334, 24333, 24330, runner),
    row(24339, 24334, 24339, 'sh'),
    row(24340, 24334, 24340, 'node'),
  ];

  // The setup of a pnpm project once waited out its whole start on a Vite that already answered.
  it.each([
    ['a server beside the helper', treeUnder('pnpm'), HELPER, true],
    ['a server beside its shorter wording', treeUnder('pnpm'), SHORTER_HELPER, true],
    [
      'a server beside the helper and other work',
      [...treeUnder('pnpm'), row(24341, 24334, 24341, 'node')],
      HELPER,
      false,
    ],
    [
      'a helper it does not know',
      treeUnder('pnpm'),
      HELPER.replace('kill -9', 'kill -KILL'),
      false,
    ],
    ["a helper that is not pnpm's", treeUnder('node'), HELPER, false],
  ])('judges %s', (_case, rows, beside, alone) => {
    const listeners = [{ pid: 24340, port: PORT, host: '127.0.0.1', cwd: null, command: 'node' }];
    const commandLines = new Map([
      [24339, beside],
      [24340, 'node vite.js'],
      [24341, 'node seed.js'],
    ]);
    expect(servesAlone({ rows, commandLines, listeners, port: PORT, shells: [24333] })).toBe(alone);
  });
});

describe('runCopyApp over a real gate and a real server', () => {
  // As a dev server does, it holds a child of its own (Vite's esbuild) and never returns.
  const SERVER = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
spawn('sleep', ['60'], { stdio: 'ignore' });
require('node:http')
  .createServer((_req, res) => res.end('up'))
  .listen(Number(process.env.PORT), '127.0.0.1', () => writeFileSync('server.pid', String(process.pid)));
`;
  let folder = '';
  let group: number | null = null;
  const endGroup = (): void => {
    if (group === null) return;
    try {
      process.kill(-group, 'SIGKILL');
    } catch {
      // The group is already gone.
    }
    group = null;
  };
  afterEach(() => {
    endGroup();
    rmSync(folder, { recursive: true, force: true });
  });

  async function start(command: string) {
    folder = mkdtempSync(join(tmpdir(), '10db-copy-serve-'));
    writeFileSync(join(folder, 'server.cjs'), SERVER);
    const port = await freePort(null);
    const result = await runCopyApp(
      {
        gate: createGateRunner({ sandbox: null, logger: silentLogger }),
        camera: { signIn: () => Promise.reject(new Error('nothing signs in')) },
        dataDir: folder,
        now: () => Date.now(),
        sessionEnv: () => ({ PATH: process.env['PATH'] ?? '' }),
        rules: () => [],
        checkouts: () => [],
        answers: appAnswers,
        // The Mac's own reading is lsof's, which a Linux runner lacks: the server says its pid instead.
        listeners: () =>
          Promise.resolve([
            {
              pid: Number(readFileSync(join(folder, 'server.pid'), 'utf8')),
              port,
              host: '127.0.0.1',
              cwd: folder,
              command: 'node',
            },
          ]),
        stacks: {
          containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
          stackOnPort: () => Promise.resolve([]),
        },
        copyName: () => null,
        statusAt: () => Promise.resolve(200),
      },
      {
        id: mintId('Project'),
        repoPath: folder,
        sandboxLoopback: true,
        sandboxDocker: false,
        appUrl: null,
        devLoginCommand: null,
        appStartCommand: command,
        copiesRunApp: true,
      },
      { copyId: CopyId.parse('abc123abc123'), folder, appUrl: null },
      DAEMON_PORT,
      AbortSignal.timeout(20_000),
      {
        port,
        envFiles: [],
        onSpawn: (pid) => {
          group = pid;
        },
      },
    );
    return { result, url: `http://127.0.0.1:${String(port)}` };
  }

  // A drafted dev server never exits, so a setup once sat on its start for the whole 20 minutes.
  it('is up while a foreground server still runs, and its group ends it', async () => {
    const { result, url } = await start('echo starting\nnode server.cjs');
    expect(result).toMatchObject({
      ok: true,
      appUrl: url,
      release: expect.any(Function) as unknown,
    });
    expect(await appAnswers(url)).toBe(true);
    endGroup();
    await waitForAsync(async () => !(await appAnswers(url)));
  });

  it('is not up on a backgrounded server until the work after it is done', async () => {
    const { result } = await start(
      'node server.cjs >/dev/null 2>&1 &\nwhile [ ! -s server.pid ]; do sleep 0.05; done\nsleep 3\ntouch seeded',
    );
    expect(result).toMatchObject({ ok: true });
    expect(existsSync(join(folder, 'seeded'))).toBe(true);
  });
});
