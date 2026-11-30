import { createServer } from 'node:http';
import { getProject, patchProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { answers } from './probe';
import { createWorktreePreviews, type WorktreePreviews } from './worktree-preview';

// A worktree lane's check runs the project's preview command in its worktree on a port of its own, and
// stops it after; a command that keeps its own port is said to, not waited on in silence. Real child
// processes under the unsandboxed gate runner, as the shared preview's tests run.

let w: PassWorld;
let dir: TempDir;
let previews: WorktreePreviews | null = null;

afterEach(async () => {
  await previews?.stop();
  previews = null;
  w.close();
  dir.cleanup();
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  await new Promise<void>((resolve) =>
    probe.close(() => {
      resolve();
    }),
  );
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

/** A dev server listening on `port`, which may name the shell's PORT. */
const serving = (port: string): string =>
  `exec '${process.execPath}' -e "require('http').createServer((q, s) => s.end(process.cwd())).listen(${port}, '127.0.0.1')"`;

async function setUp(command: (appPort: number) => string): Promise<{ app: string }> {
  dir = tempDir('worktree-preview');
  w = await openPassWorld({ project: { sandboxLoopback: true } });
  const appPort = await freePort();
  const app = `http://127.0.0.1:${String(appPort)}`;
  w.h.state.write((ctx) =>
    patchProject(ctx, w.h.project.id, { appUrl: app, previewCommand: command(appPort) }),
  );
  previews = createWorktreePreviews({
    gate: createGateRunner({ sandbox: null, logger: silentLogger }),
    dataDir: dir.path,
    sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
    rules: () => [],
    checkouts: () => [w.h.repo],
    logger: silentLogger,
    timing: { answerWithinMs: 3_000, probeEveryMs: 20, stopWithinMs: 500 },
  });
  return { app };
}

describe("a worktree's preview", () => {
  it('serves the worktree on a port of its own and stops when the check is done', async () => {
    const { app } = await setUp(() => serving('process.env.PORT'));
    const served = await previews?.serve({
      project: getProject(w.h.store.db, w.h.project.id),
      folder: dir.path,
      copyId: null,
      avoid: [],
      signal: new AbortController().signal,
    });
    if (!served?.ok) throw new Error(`not served: ${served?.why ?? 'no previews'}`);
    expect(served.appUrl).not.toBe(app);
    expect(await answers(app)).toBe(false);
    const body = await (await fetch(served.appUrl)).text();
    expect(body).toBe(dir.path);
    await served.stop();
    expect(await answers(served.appUrl)).toBe(false);
  });

  it("says when the command can't take another port", async () => {
    // The port is worked out, so its number is nowhere on the command line to move.
    const { app } = await setUp((appPort) => serving(`${String(appPort - 1)} + 1`));
    const lane = new AbortController();
    const served = await previews?.serve({
      project: getProject(w.h.store.db, w.h.project.id),
      folder: dir.path,
      copyId: null,
      avoid: [],
      signal: lane.signal,
    });
    expect(served?.ok).toBe(false);
    if (served?.ok !== false) return;
    expect(served.why).toContain("can't take another port");
    expect(served.why).toContain(app);
    // What it started is stopped with the answer.
    expect(await answers(app)).toBe(false);
  });
});
