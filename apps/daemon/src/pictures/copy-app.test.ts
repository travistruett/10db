import { CopyId, mintId } from '@10db/contracts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { copyAppPort } from '../sandbox';
import type { GateResult } from '../verify';
import { copyAppAddress, runCopyApp } from './copy-app';

// Value: protects=a copy's pictures are taken only at a loopback origin its command printed last;
// fails_when=an earlier line, a path, another host or the daemon's own port is taken as the copy's app;
// why_new=a parser of child-process output (core: parsers);
// no_claim=the address answers, or belongs to this copy rather than another.

const DAEMON_PORT = 7420;

describe('copyAppAddress', () => {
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
    ["the daemon's own port", `http://localhost:${String(DAEMON_PORT)}`, null],
    ['a path', '/people', null],
    ['another host', 'http://elsewhere.example:9100', null],
    ['a trailing slash', 'starting\nhttp://127.0.0.1:9100/\n', 'http://127.0.0.1:9100'],
    ['an address with a path', 'http://localhost:9100/people', null],
    ['nothing', '\n\n', null],
  ])('reads %s', (_case, output, expected) => {
    expect(copyAppAddress(output, DAEMON_PORT)).toBe(expected);
  });
});

// Value: protects=a start command that prints no address (`make up`) serves at the address it was told,
// and one that names the builder's own app or the daemon's port is still refused;
// fails_when=a quiet start is a failure, or another app is taken for the copy's;
// why_new=which app a copy's pictures sign in to (core: isolation of copies);
// no_claim=the app at that address is the copy's own code.
describe('runCopyApp', () => {
  const copyId = CopyId.parse('abc123abc123');
  const told = `http://127.0.0.1:${String(copyAppPort(copyId))}`;
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const run = (printed: string, ownApp = 'http://localhost:3000', silent = 0) => {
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
});

// Value: protects=a start command that is only slow (a database template rebuilt for new migrations)
// is told apart from one that is wrong; fails_when=a run that ran out of time reads as a plain failure and
// sends a setup agent to rewrite the saved command; why_new=escaped bug (a pass sent to setup on a timeout);
// no_claim=pass-apps maps timedOut to a failed App step, or the gate runner enforces the limit.
describe('runCopyApp timeout', () => {
  it('says a run that ran out of time did, with the line it was on', async () => {
    const data = tempDir('copy-app-data');
    const copy = tempDir('copy-app-copy');
    try {
      const gate = {
        run: (): Promise<GateResult> =>
          Promise.resolve({
            exitCode: 1,
            durationMs: 1_200_000,
            tail: 'migrating\nrebuilding the template database\n',
            logPath: '',
            timedOut: true,
            aborted: false,
            blockedHosts: [],
          }),
      };
      const result = await runCopyApp(
        {
          gate,
          camera: { signIn: () => Promise.reject(new Error('unused')) },
          dataDir: data.path,
          now: () => 1,
          sessionEnv: () => ({}),
          rules: () => [],
          checkouts: () => [],
          answers: () => Promise.resolve(false),
          stacks: {
            containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
            stackOnPort: () => Promise.resolve([]),
          },
          copyName: () => null,
          statusAt: () => Promise.resolve(200),
        },
        {
          id: mintId('Project'),
          repoPath: copy.path,
          sandboxLoopback: true,
          sandboxDocker: false,
          appUrl: null,
          devLoginCommand: null,
          appStartCommand: 'make migrate && make up',
          copiesRunApp: true,
        },
        { copyId: CopyId.parse('3f2a9c4b7e1d'), folder: copy.path, appUrl: null },
        7420,
        new AbortController().signal,
      );
      expect(result).toMatchObject({
        ok: false,
        timedOut: true,
        problem: expect.stringContaining(
          'ran out of time after 20 minutes while: rebuilding the template database',
        ) as string,
      });
    } finally {
      data.cleanup();
      copy.cleanup();
    }
  });
});
