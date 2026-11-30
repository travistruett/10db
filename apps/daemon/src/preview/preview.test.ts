import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectId } from '@10db/contracts';
import { patchProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { captureLogs, type LogCapture } from '../../test/log-capture';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { answers } from './probe';
import { startPreview, type Preview, type PreviewTiming } from './preview';
import type { PreviewLedgers } from './preview-ledger';

// A hold keeps the project's preview command running in Your folder (under the gate's sandbox; none
// here, as for the gate tests that need none) at the app address. Real database and child process.

let w: PassWorld;
let dir: TempDir;
let logs: LogCapture;
let preview: Preview | null = null;
const servers: Server[] = [];

afterEach(async () => {
  await preview?.stop();
  preview = null;
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) =>
          s.close(() => {
            resolve();
          }),
        ),
    ),
  );
  w.close();
  dir.cleanup();
});

/** A port nothing listens on yet. */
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

/** A dev server that serves the app at `port` and notes each start in `marks`. */
const serving = (port: number, marks: string): string =>
  `echo start >> '${marks}'; exec '${process.execPath}' -e "require('http').createServer((q, s) => s.end('ok')).listen(${String(port)}, '127.0.0.1')"`;

interface Setup {
  readonly app: string;
  readonly port: number;
  readonly marks: string;
  readonly projectId: ProjectId;
}

/** A pass on a project whose app is at a free port and whose preview command is `command`. */
async function world(
  command: (port: number, marks: string) => string | null = serving,
  loopback = true,
): Promise<Setup> {
  dir = tempDir('preview');
  w = await openPassWorld({ project: { sandboxLoopback: loopback } });
  const port = await freePort();
  const app = `http://127.0.0.1:${String(port)}`;
  const marks = join(dir.path, 'starts');
  w.h.state.write((ctx) =>
    patchProject(ctx, w.h.project.id, { appUrl: app, previewCommand: command(port, marks) }),
  );
  logs = captureLogs();
  return { app, port, marks, projectId: w.h.project.id };
}

function start(
  timing: Partial<PreviewTiming> = {},
  ledgers: PreviewLedgers | null = null,
): Preview {
  preview = startPreview({
    ledgers,
    state: w.h.state,
    bus: w.h.bus,
    gate: createGateRunner({ sandbox: null, logger: silentLogger }),
    dataDir: dir.path,
    sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
    rules: () => [],
    checkouts: () => [w.h.repo],
    logger: logs.logger,
    timing: {
      restartAfterMs: 20,
      answerWithinMs: 5_000,
      probeEveryMs: 20,
      stopWithinMs: 500,
      ...timing,
    },
  });
  return preview;
}

const starts = (marks: string): number =>
  existsSync(marks) ? readFileSync(marks, 'utf8').split('\n').filter(Boolean).length : 0;
describe('the preview of a project outside a pass', () => {
  it('starts only for a hold, and answers at the project app address', async () => {
    const { app, marks, projectId } = await world();
    const held = start();
    // An open pass alone starts nothing: its app runs in its copy.
    expect(await answers(app)).toBe(false);
    expect(starts(marks)).toBe(0);
    expect(await held.hold(projectId)).toEqual({ up: true });
    expect(await answers(app)).toBe(true);
    expect(starts(marks)).toBe(1);
  });
});
