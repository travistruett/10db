import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';

import { SANDBOXED } from './fixtures.ts';
import { readRepoFile, repoRoot } from './workspace.ts';

const run = promisify(execFile);
const TEST_BUILD = 'app.10db.desktop.dictation.dev.test';

// 10db and what it starts must never be able to hear: macOS would give an agent what they hold.
it('gives the microphone to neither the app nor its Node runtime', () => {
  for (const file of ['Info.plist', 'entitlements/desktop.plist', 'entitlements/node.plist']) {
    const text = readRepoFile(`apps/desktop/src-tauri/${file}`);
    expect(text).not.toContain('NSMicrophoneUsageDescription');
    expect(text).not.toContain('com.apple.security.device.audio-input');
  }
});

// The wire is spoken up to `ready` or `unsupported` and no further: `record` would make macOS ask
// for the microphone. The helper is run directly, never opened.
describe.skipIf(process.platform !== 'darwin')('the dictation helper (macOS only)', () => {
  let work = '';
  let testBuild = '';
  let releaseBuild = '';
  const children: ChildProcess[] = [];

  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'dh-'));
    const script = join(repoRoot, 'apps/desktop/scripts/build-dictation-helper.ts');
    await run(process.execPath, [script, '--dev', TEST_BUILD]);
    await run(process.execPath, [script]);
    const out = join(repoRoot, 'apps/desktop/src-tauri/target/dictation-helper');
    testBuild = join(out, TEST_BUILD, '10db Dictation Dev.app/Contents/MacOS/dictation');
    releaseBuild = join(out, '10db Dictation.app/Contents/MacOS/dictation');
    for (const name of ['attacker', 'genuine']) {
      const source = join(repoRoot, `tests/repo/fixtures/dictation-peer/${name}.c`);
      await run('cc', ['-o', join(work, name), source]);
    }
  }, 180_000);

  afterAll(() => {
    for (const child of children) child.kill('SIGKILL');
    rmSync(work, { recursive: true, force: true });
  });

  /** Skips, saying so, on a Mac whose tools can't build the helper; CI must be able to. */
  function needsHelper(context: TestContext): void {
    if (existsSync(testBuild)) return;
    if (process.env['CI']) throw new Error('no macOS 26 SDK or later, so no dictation helper');
    context.skip('no macOS 26 SDK or later, so no dictation helper');
  }

  function start(program: string, args: string[]): ChildProcess {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    children.push(child);
    return child;
  }

  /**
   * Speaks 10db's side to a helper honestly, up to its answer. Returns what it sent: the length of
   * its challenge and the line after it, both empty when it closes without a word.
   */
  async function greet(helper: string, path: string): Promise<{ challenge: number; said: string }> {
    const server = createServer();
    server.listen(path);
    await once(server, 'listening');
    const connection = once(server, 'connection') as Promise<[Socket]>;
    const child = start(helper, [path]);
    const exited = once(child, 'exit');
    const [socket] = await connection;
    server.close();
    let heard = Buffer.alloc(0);
    let answered = false;
    socket.on('data', (data: Buffer) => {
      heard = Buffer.concat([heard, data]);
      if (!answered && heard.length >= 32) {
        answered = true;
        socket.write(heard.subarray(0, 32));
      }
      if (heard.length > 32 && heard.at(-1) === 10) socket.end();
    });
    socket.on('error', () => {
      // A helper that refuses may be gone before this byte is read.
    });
    socket.write('H');
    await Promise.all([once(socket, 'close'), exited]);
    return { challenge: Math.min(heard.length, 32), said: heard.subarray(32).toString() };
  }

  // The caller is Node, whose Developer ID signature macOS can't check inside a sandbox; CI runs this.
  it.skipIf(SANDBOXED)('answers 10db, and ends when the socket closes', async (context) => {
    needsHelper(context);
    const { challenge, said } = await greet(testBuild, join(work, 'honest'));

    expect(challenge).toBe(32);
    expect(said).toMatch(/^\{"type":"(ready|unsupported)"\}\n$/);
  });

  it('answers nobody when it has no signing team and is no test build', async (context) => {
    needsHelper(context);
    expect(await greet(releaseBuild, join(work, 'release'))).toEqual({ challenge: 0, said: '' });
  });

  it.for(['silent', 'answers'])(
    'gives nothing to a process that becomes 10db while another keeps the socket and is %s',
    async (mode, context) => {
      needsHelper(context);
      const path = join(work, mode);
      const attacker = start(join(work, 'attacker'), [path, join(work, 'genuine'), mode]);
      let heard = '';
      attacker.stdout?.on('data', (data) => (heard += String(data)));
      const ended = once(attacker, 'close');
      await expect.poll(() => heard).toContain('listening');
      const helper = start(testBuild, [path]);
      const exited = once(helper, 'exit');
      await Promise.all([ended, exited]);

      // Challenged: its first look passed, so only what follows refused the attack.
      expect(heard).toBe('listening\nchallenged\nheard:\n');
    },
  );
});
