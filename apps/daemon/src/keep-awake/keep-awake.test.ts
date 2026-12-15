import { KeepAwakeMode } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createSharingSettings, type SharingSettings } from '../sharing';
import {
  createKeepAwake,
  type CaffeinateProcess,
  type CaffeinateSpawner,
  type KeepAwake,
} from './index';

interface FakeCaffeinate {
  readonly pid: number;
  stopped: boolean;
  exit(): void;
}

function fakeSpawner(): { spawn: CaffeinateSpawner; procs: FakeCaffeinate[] } {
  const procs: FakeCaffeinate[] = [];
  const spawn: CaffeinateSpawner = (pid): CaffeinateProcess => {
    let resolveExit: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    const proc: FakeCaffeinate = {
      pid,
      stopped: false,
      exit: () => {
        resolveExit();
      },
    };
    procs.push(proc);
    return {
      stop() {
        proc.stopped = true;
        resolveExit();
      },
      exited,
    };
  };
  return { spawn, procs };
}

const DAEMON_PID = 4242;

let close: () => void;
let base: ReturnType<typeof createTestStore>['store'];
let state: StateStore;
let fake: ReturnType<typeof fakeSpawner>;
let keepAwake: KeepAwake;
let sharing: SharingSettings;

beforeEach(() => {
  ({ store: base, close } = createTestStore());
  state = createStateStore(base, createEventBus());
  fake = fakeSpawner();
  sharing = createSharingSettings(state);
  keepAwake = createKeepAwake({
    state,
    spawn: fake.spawn,
    daemonPid: DAEMON_PID,
    logger: silentLogger,
    reachable: () => sharing.enabled() && sharing.stayReachable(),
  });
});
afterEach(() => {
  keepAwake.stop();
  close();
});

describe('keep-awake', () => {
  it('defaults to while_running and holds nothing while no lane runs', () => {
    keepAwake.refresh();
    expect(keepAwake.status()).toEqual({
      mode: KeepAwakeMode.WhileRunning,
      active: false,
      reachable: false,
    });
    expect(fake.procs).toEqual([]);
  });

  it('holds caffeinate with no lane while Stay Reachable is on and sharing is, and lets go when sharing stops', () => {
    keepAwake.setMode(KeepAwakeMode.Off);
    sharing.setStayReachable(true);
    keepAwake.refresh();
    expect(fake.procs).toEqual([]);

    sharing.enable(4319, 4320);
    keepAwake.refresh();
    expect(keepAwake.status()).toEqual({ mode: KeepAwakeMode.Off, active: true, reachable: true });
    expect(fake.procs.map((proc) => proc.stopped)).toEqual([false]);

    sharing.setEnabled(false);
    keepAwake.refresh();
    expect(keepAwake.status()).toEqual({
      mode: KeepAwakeMode.Off,
      active: false,
      reachable: false,
    });
    expect(fake.procs.map((proc) => proc.stopped)).toEqual([true]);
  });
});
