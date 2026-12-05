import { join } from 'node:path';
import { EventType, mintId } from '@10db/contracts';
import { createStore, DB_MIGRATIONS_DIR, migrateDatabase, openDatabase } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { GATE_TIMEOUT_CAP_MS, gateTimeoutFor, gateTimeoutMs } from './gate-timeout';

const MIN = 60_000;
const FLOOR = 30 * MIN;

describe('gateTimeoutMs', () => {
  it.each([
    ['no history keeps the floor', [], FLOOR],
    ['twice the typical pass', [25 * MIN, 20 * MIN, 22 * MIN], 44 * MIN],
    ['one outlier does not move the typical pass', [10 * MIN, 12 * MIN, 90 * MIN], FLOOR],
    ['a quick suite never goes under the floor', [3 * MIN, 5 * MIN], FLOOR],
    ['a very slow suite is capped', [90 * MIN, 100 * MIN], GATE_TIMEOUT_CAP_MS],
  ])('%s', (_name, history, expected) => {
    expect(gateTimeoutMs(history, FLOOR)).toBe(expected);
  });
});

describe('gateTimeoutFor', () => {
  let dir: TempDir | undefined;
  afterEach(() => dir?.cleanup());

  it('gives a timed-out command one and a half times the deadline, once, until it passes', () => {
    dir = tempDir('gate-timeout');
    const db = openDatabase(join(dir.path, 'db.sqlite'));
    migrateDatabase(db, DB_MIGRATIONS_DIR);
    const state = createStateStore(createStore(db), createEventBus());
    const projectId = mintId('Project');
    const finished = (
      command: string,
      run: { exitCode: number; durationMs: number; timedOut: boolean; timeoutMs: number },
    ): void => {
      state.write((w) => {
        w.emit({
          type: EventType.GateFinished,
          entityType: 'batch',
          entityId: mintId('Batch'),
          data: { projectId, command, aborted: false, ...run },
        });
      });
    };
    const timedOut = (timeoutMs: number): void => {
      finished('make gate', { exitCode: 1, durationMs: timeoutMs, timedOut: true, timeoutMs });
    };
    const deadline = (command = 'make gate'): number =>
      gateTimeoutFor(state.db, projectId, command, FLOOR);

    timedOut(32 * MIN);
    expect(deadline()).toBe(48 * MIN);
    expect(deadline('make check')).toBe(FLOOR);

    // A run that failed on its own does not take the room away: the command has still not passed.
    finished('make gate', {
      exitCode: 1,
      durationMs: 40 * MIN,
      timedOut: false,
      timeoutMs: 48 * MIN,
    });
    timedOut(48 * MIN);
    expect(deadline()).toBe(48 * MIN);

    finished('make gate', {
      exitCode: 0,
      durationMs: 25 * MIN,
      timedOut: false,
      timeoutMs: 48 * MIN,
    });
    expect(deadline()).toBe(50 * MIN);

    // A later timeout is a first one again, and a deadline near the cap stops at it.
    timedOut(100 * MIN);
    expect(deadline()).toBe(GATE_TIMEOUT_CAP_MS);
    db.$client.close();
  });
});
