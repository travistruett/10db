import { join } from 'node:path';
import { EventType, mintId } from '@10db/contracts';
import { createStore, DB_MIGRATIONS_DIR, migrateDatabase, openDatabase } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { createGateRunner, type GateRequest } from './gate-runner';
import { createGateSlots, limitGates } from './gate-slots';
import { gateTimeoutFor } from './gate-timeout';

const FLOOR_MS = 200;
const COMMAND = 'make gate';

let dir: TempDir | undefined;
afterEach(() => dir?.cleanup());

describe('a gate queued behind a gate that timed out', () => {
  it('reads the raised deadline, because the timeout is recorded before the slot is freed', async () => {
    dir = tempDir('gate-queue-timeout');
    const db = openDatabase(join(dir.path, 'db.sqlite'));
    migrateDatabase(db, DB_MIGRATIONS_DIR);
    const state = createStateStore(createStore(db), createEventBus());
    const projectId = mintId('Project');
    const slots = createGateSlots(1);
    const gates = limitGates(createGateRunner({ sandbox: null, logger: silentLogger }), {
      slots,
      clock: new ManualClock(),
      logger: silentLogger,
    });
    const base = {
      project: { repoPath: dir.path, sandboxLoopback: true },
      env: { PATH: process.env['PATH'] ?? '' },
      rules: [],
      checkouts: [],
    } satisfies Partial<GateRequest>;

    // Each lane reads its deadline as its gate may start, as the lane runner and the ship gate do.
    const first = { deadline: 0 };
    const second = { deadline: 0 };
    const request = (command: string, seen: { deadline: number }): GateRequest => ({
      ...base,
      command,
      logPath: join(dir?.path ?? '', `${command.replace(/\W+/g, '-')}.log`),
      timeoutMs: () => {
        seen.deadline = gateTimeoutFor(state.db, projectId, COMMAND, FLOOR_MS);
        return seen.deadline;
      },
      // The caller's record of a run that timed out, as the real writers make it.
      onFinished: (ran) => {
        if (!ran.timedOut) return;
        state.write((w) => {
          w.emit({
            type: EventType.GateFinished,
            entityType: 'batch',
            entityId: mintId('Batch'),
            data: {
              projectId,
              command: COMMAND,
              exitCode: ran.exitCode,
              durationMs: ran.durationMs,
              aborted: false,
              timedOut: true,
              timeoutMs: seen.deadline,
            },
          });
        });
      },
    });

    // The first holds the only slot and outlasts its deadline; the second is queued behind it.
    const ranFirst = gates.run(request('sleep 5', first));
    const ranSecond = gates.run(request('true', second));
    const [a, b] = await Promise.all([ranFirst, ranSecond]);

    expect(a.timedOut).toBe(true);
    expect(first.deadline).toBe(FLOOR_MS);
    expect(b.exitCode).toBe(0);
    expect(second.deadline).toBe(FLOOR_MS * 1.5);
    db.$client.close();
  });
});
