import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, waitFor, waitForAsync, type TempDir } from '../../test/fixtures';
import { silentLogger } from '../log';
import { createGateRunner } from './gate-runner';

// A copy's started app backgrounds a server and returns: the server must outlive the command, in its
// process group so its owner can end it, and only a run that asks keeps anything.

let dir: TempDir;
let leader: number | null = null;

afterEach(() => {
  if (leader !== null)
    try {
      process.kill(-leader, 'SIGKILL');
    } catch {
      // The group is already gone.
    }
  leader = null;
  dir.cleanup();
});

const SERVER = `
const http = require('node:http');
const fs = require('node:fs');
const server = http.createServer((_req, res) => res.end('up'));
server.listen(0, '127.0.0.1', () => fs.writeFileSync('port', String(server.address().port)));
`;

async function runBackgrounding(keepProcesses: boolean): Promise<number> {
  dir = tempDir('gate-keep');
  writeFileSync(join(dir.path, 'server.js'), SERVER);
  const gate = createGateRunner({ sandbox: null, logger: silentLogger });
  const result = await gate.run({
    project: { repoPath: dir.path, sandboxLoopback: true },
    command: `node server.js >/dev/null 2>&1 &\nwhile [ ! -s port ]; do sleep 0.05; done`,
    logPath: join(dir.path, 'gate.log'),
    timeoutMs: 20_000,
    env: { PATH: process.env['PATH'] ?? '' },
    rules: [],
    checkouts: [],
    onSpawn: (pid) => {
      leader = pid;
    },
    ...(keepProcesses ? { keepProcesses: true } : {}),
  });
  expect(result.exitCode).toBe(0);
  return Number(readFileSync(join(dir.path, 'port'), 'utf8'));
}

const answers = async (port: number): Promise<boolean> =>
  fetch(`http://127.0.0.1:${String(port)}/`).then(
    () => true,
    () => false,
  );

describe('a gate run that keeps its processes', () => {
  it('leaves the backgrounded server answering, and its group ends it', async () => {
    const port = await runBackgrounding(true);
    expect(await answers(port)).toBe(true);
    const group = leader;
    if (group === null) throw new Error('no group');
    process.kill(-group, 'SIGKILL');
    await waitForAsync(async () => !(await answers(port)));
  });

  it('ends the backgrounded server with the command when it does not ask', async () => {
    const port = await runBackgrounding(false);
    await waitFor(() => leader !== null);
    await waitForAsync(async () => !(await answers(port)));
  });
});
