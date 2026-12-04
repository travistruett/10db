import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkstreamId } from '@10db/contracts';
import { heldGateLogPath, nextGateRun, noteGateHeld } from './gate-log';

const ID = 'ws_01a22f4a-afe2-72d5-8db0-872bf674d892' as WorkstreamId;

describe('nextGateRun', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gate-log-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts at one past the evidenced gates when no log is on disk', () => {
    expect(nextGateRun(join(dir, 'missing'), ID, 0)).toBe(1);
    expect(nextGateRun(dir, ID, 2)).toBe(3);
  });

  it('skips the log of a gate that was stopped before it recorded evidence', () => {
    // The precheck the old sweep aborted left `-1.log` and no evidence; reusing its name kept the old
    // file's creation time, so the new gate looked half an hour old.
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${ID}-1.log`), '');
    writeFileSync(join(dir, `${ID}-1-rerun.log`), '');
    writeFileSync(join(dir, `${ID}-4.log`), '');
    writeFileSync(join(dir, 'ws_other-9.log'), '');
    expect(nextGateRun(dir, ID, 0)).toBe(5);
  });

  it('gives the next run its own log after a run that was held and never started', () => {
    // A gate held for load or an update runs no process, so it has no log and no evidence; its note
    // must keep its number, or the run after a restart takes it and the held run leaves no trace.
    const held = heldGateLogPath(dir, ID, 2);
    noteGateHeld(held, 'held: the Mac is overloaded, since 00:49');
    noteGateHeld(held, 'held: an update is waiting, since 00:58');
    expect(readFileSync(held, 'utf8')).toBe(
      'held: the Mac is overloaded, since 00:49\nheld: an update is waiting, since 00:58\n',
    );
    expect(nextGateRun(dir, ID, 1)).toBe(3);
  });
});
