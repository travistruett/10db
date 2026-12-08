import { CopyId, mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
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

// Value: protects=a copy app command that is only slow (a database template rebuilt for new migrations)
// is told apart from one that is wrong; fails_when=a run that ran out of time reads as a plain failure and
// sends a setup agent to rewrite the saved command; why_new=escaped bug (a pass sent to setup on a timeout);
// no_claim=the timeout limit is enforced by the gate runner, or the card shows the words.

describe('runCopyApp', () => {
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
        },
        {
          id: mintId('Project'),
          repoPath: copy.path,
          sandboxLoopback: true,
          sandboxDocker: false,
          appUrl: null,
          devLoginCommand: null,
          copyDevLoginCommand: null,
          copyAppCommand: 'make migrate && make up',
        },
        { copyId: CopyId.parse('3f2a9c4b7e1d'), folder: copy.path, appUrl: null },
        7420,
        new AbortController().signal,
      );
      expect(result).toMatchObject({
        ok: false,
        timedOut: true,
        problem: 'it ran out of time after 20 minutes while: rebuilding the template database',
      });
    } finally {
      data.cleanup();
      copy.cleanup();
    }
  });
});
