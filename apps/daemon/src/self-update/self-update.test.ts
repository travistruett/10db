import { InboxState, type ProjectId, type ShapeId } from '@10db/contracts';
import { createTestStore, getAppSetting, listInbox, seedProject, setAppSetting } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitForAsync } from '../../test/fixtures';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService, type InboxService } from '../inbox';
import { silentLogger, type Logger } from '../log';
import { createStatusService, STATUS_HYSTERESIS_MS, type StatusService } from '../status';
import {
  createSelfUpdate,
  SELF_UPDATE_APPLYING_KEY,
  type ApplyResult,
  type ScriptStatus,
  type SelfUpdate,
  type StageResult,
} from './self-update';
import {
  COPY_WAIT_MAX_MS,
  DRAIN_HOLD_CAP_MS,
  SELF_UPDATE_INSTALLED_AT_KEY,
  UPDATE_WINDOW_MS,
} from './update-window';

const RUNNING = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const STAGED = { dir: '/data/self-update/stage', commit: NEW };
const STAGED_OK: StageResult = { ok: true, current: false, ...STAGED };
const WAIT_LIMIT_MS = 15 * 60_000;

let close: () => void;
let state: StateStore;
let projectId: ProjectId;
let clock: ManualClock;
let statusService: StatusService;

/** Everything the update asks of the outside world, scripted per test. */
interface World {
  head: string | Error;
  /** Whether main's head is ahead of the running commit, as GitHub's comparison says. */
  ahead: boolean | Error;
  /** Whether the staged build is ahead of the running commit; an error when GitHub can't say. */
  stagedAhead: boolean | Error;
  /** The subjects of the commits between the running build and the staged one. */
  subjects: string[];
  /** The two commits each read of those subjects asked about. */
  subjectsAsked: [string, string][];
  /** The repositories and running commits stage was asked about. */
  stagedFrom: string[];
  stagedFor: string[];
  /** The commit each stage was told not to fetch: the one the builder rolled back from. */
  stagedSkipping: (string | null)[];
  /** The commit already staged that each stage was told to keep when it is still the newest. */
  stagedKeeping: (string | null)[];
  stage: () => Promise<StageResult>;
  /** Stops a stage under way, as the installer kills the script's process group. */
  stopStage: () => Promise<void>;
  /** Whether the builder's switch installs by itself; a test turns it off part way. */
  automatic: boolean;
  /** The commit make rollback-app recorded it replaced, until the daemon takes it in. */
  rolledBackFrom: string | null;
  /** Called as the installer's apply is: a throw here is a synchronous throw from apply. */
  apply: () => { readonly ok: true } | Extract<ApplyResult, { ok: false }>;
  /** Settles when apply answers: until then the install is starting. */
  applyAnswers: Promise<void>;
  busy: number;
  /** The open passes whose copy is on its way to ready. */
  copies: number;
  /** The shaping conversations whose turn runs: part of `busy`, named. */
  shapes: { id: ShapeId; title: string }[];
  /** The gates with a process running: part of `busy`, named. */
  gates: { label: string }[];
  /** What the update says it waits on. */
  waitsOn: string;
  /** How long a staged build waits for an idle moment before the factory drains for it. */
  waitLimitMs: number;
  /** When the drain began, as the update told the factory; null while it does not drain. */
  drainedSince: Date | null;
  /** What the work count becomes once new work is paused: a lane that started in between. */
  busyAfterPause: number | null;
  /** Settles once the scheduler is stopped and has finished the tick it was in. */
  pause: () => Promise<void>;
  status: ScriptStatus | null;
  /** Ends the detached install script while this daemon is still running. */
  endScript: () => void;
  calls: string[];
}
let world: World;

function make(
  overrides: {
    runningCommit?: string | null;
    cardProject?: ProjectId | null;
    headOf?: () => Promise<string>;
    /** Whether `head` is ahead of `base`; the default answers from `world`. */
    isAhead?: (repo: string, base: string, head: string) => Promise<boolean>;
    logger?: Logger;
    inbox?: InboxService;
  } = {},
): SelfUpdate {
  return createSelfUpdate({
    state,
    inbox: overrides.inbox ?? createInboxService({ state, onParkedAnswer: () => undefined }),
    status: statusService,
    clock,
    logger: overrides.logger ?? silentLogger,
    runningCommit: overrides.runningCommit === undefined ? RUNNING : overrides.runningCommit,
    intervalMs: 120_000,
    repository: 'o/10db',
    automatic: () => world.automatic,
    cardProject: () => (overrides.cardProject === undefined ? projectId : overrides.cardProject),
    headOf:
      overrides.headOf ??
      (() =>
        world.head instanceof Error ? Promise.reject(world.head) : Promise.resolve(world.head)),
    isAhead:
      overrides.isAhead ??
      ((_repo, _base, head) => {
        if (head === world.head) {
          return world.ahead instanceof Error
            ? Promise.reject(world.ahead)
            : Promise.resolve(world.ahead);
        }
        return world.stagedAhead instanceof Error
          ? Promise.reject(world.stagedAhead)
          : Promise.resolve(world.stagedAhead);
      }),
    commitSubjects: (_repo, base, head) => {
      world.subjectsAsked.push([base, head]);
      return Promise.resolve(world.subjects);
    },
    stage: (target, running, skip, keep) => {
      world.calls.push('stage');
      world.stagedFrom.push(target.repo);
      world.stagedFor.push(running);
      world.stagedSkipping.push(skip);
      world.stagedKeeping.push(keep);
      return world.stage();
    },
    stopStage: () => {
      world.calls.push('stop-stage');
      return world.stopStage();
    },
    rollback: {
      read: () => world.rolledBackFrom,
      clear: () => {
        world.calls.push('clear-rollback');
        world.rolledBackFrom = null;
      },
    },
    apply: () => {
      world.calls.push('apply');
      const result = world.apply();
      if (!result.ok) return world.applyAnswers.then(() => result);
      const ended = new Promise<void>((resolve) => {
        world.endScript = resolve;
      });
      return world.applyAnswers.then(() => ({ ...result, ended }));
    },
    midSession: () => world.busy,
    copiesOnTheirWay: () => world.copies,
    shapeTurns: () => world.shapes,
    gates: () => world.gates,
    waitsOn: () => world.waitsOn,
    waitLimitMs: () => world.waitLimitMs,
    drain: {
      begin: (since) => {
        world.calls.push('drain');
        world.drainedSince = since;
      },
      end: () => {
        world.calls.push('undrain');
        world.drainedSince = null;
      },
    },
    pause: () => {
      world.calls.push('pause');
      if (world.busyAfterPause !== null) world.busy = world.busyAfterPause;
      return world.pause();
    },
    resume: () => {
      world.calls.push('resume');
    },
    outcome: {
      read: () => world.status,
      clear: () => {
        world.status = null;
      },
    },
  });
}

const cards = () =>
  listInbox(state.db, {}).filter((item) => item.title.startsWith('Updating 10db'));
/** Who decides each card, in a stable order: `rule` is a status in Activity, `builder` an ask. */
const deciders = () =>
  cards()
    .map((item) => (item.detail?.['decider'] === 'builder' ? 'builder' : 'rule'))
    .sort();

beforeEach(() => {
  const test = createTestStore();
  close = test.close;
  state = createStateStore(test.store, createEventBus());
  projectId = seedProject(test.store).id;
  clock = new ManualClock();
  statusService = createStatusService({ clock, onChange: () => undefined });
  world = {
    head: NEW,
    ahead: true,
    stagedAhead: true,
    subjects: [],
    subjectsAsked: [],
    stagedFrom: [],
    stagedFor: [],
    stagedSkipping: [],
    stagedKeeping: [],
    pause: () => Promise.resolve(),
    stage: () => Promise.resolve(STAGED_OK),
    stopStage: () => Promise.resolve(),
    automatic: true,
    rolledBackFrom: null,
    apply: () => ({ ok: true }),
    applyAnswers: Promise.resolve(),
    busy: 0,
    copies: 0,
    shapes: [],
    gates: [],
    waitsOn: '',
    waitLimitMs: WAIT_LIMIT_MS,
    drainedSince: null,
    busyAfterPause: null,
    status: null,
    endScript: () => undefined,
    calls: [],
  };
});
afterEach(() => {
  close();
});

describe('tick', () => {
  it('stages from the repository the app was built for, and no other', async () => {
    await make().tick();
    expect(world.stagedFrom).toEqual(['o/10db']);
    expect(world.stagedFor).toEqual([RUNNING]);
    expect(world.stagedSkipping).toEqual([null]);
  });

  it('does nothing when main is not ahead of the running commit: a build from another branch stays', async () => {
    world.ahead = false;
    const update = make();
    expect(await update.tick()).toBe('not-ahead');
    expect(update.status().availableCommit).toBeNull();
    expect(world.calls).toEqual([]);
  });

  it('never installs a build that is not ahead of the running one', async () => {
    // The head's own build has not finished, and the newest one that has is older than the app.
    world.stage = () => Promise.resolve({ ...STAGED_OK, commit: 'e'.repeat(40) });
    world.stagedAhead = false;
    const update = make();
    expect(await update.tick()).toBe('no-newer-build');
    expect(world.calls).toEqual(['stage']);
    expect(getAppSetting(state.db, SELF_UPDATE_APPLYING_KEY)).toBeUndefined();
  });
});

describe('with automatic install off', () => {
  beforeEach(() => {
    world.automatic = false;
  });

  it('stages a newer build and neither holds work nor installs until the builder asks', async () => {
    const update = make();
    expect(await update.tick()).toBe('ready');
    clock.advance(UPDATE_WINDOW_MS + WAIT_LIMIT_MS);
    expect(await update.tick()).toBe('ready');
    expect(world.calls).toEqual(['stage']);
    expect(update.status().waitingSince).not.toBeNull();

    // Asked with work running: the same drain, which installs once that work ends.
    world.busy = 1;
    update.installNow();
    await waitForAsync(async () => (await update.tick()) === 'draining');
    expect(world.calls).not.toContain('apply');
    world.busy = 0;
    expect(await update.tick()).toBe('applying');
  });

  it('keeps the staged build and lets work go on when automatic install is turned off during a drain', async () => {
    world.automatic = true;
    world.busy = 1;
    const update = make();
    await update.tick();
    clock.advance(WAIT_LIMIT_MS);
    expect(await update.tick()).toBe('draining');

    world.automatic = false;
    update.stopAutomatic();
    expect(world.drainedSince).toBeNull();
    world.busy = 0;
    expect(await update.tick()).toBe('ready');
    expect(world.calls).not.toContain('apply');
    expect(world.calls.filter((call) => call === 'stage')).toHaveLength(1);
  });

  it('says why an install the builder asked for failed, and installs only when asked again', async () => {
    world.apply = () => ({ ok: false, step: 'start-install', message: 'spawn failed' });
    const update = make();
    await update.tick();
    update.installNow();
    await waitForAsync(async () => (await update.tick()) === 'failed-before');
    expect(update.status().notInstalling).toBe('failed');
    expect(update.status().problem?.message).toContain('spawn failed');

    // The ask is spent: a retry with no new ask only brings the build back to wait.
    update.retry();
    expect(await update.tick()).toBe('ready');
    world.apply = () => ({ ok: true });
    update.installNow();
    await waitForAsync(() =>
      Promise.resolve(world.calls.filter((c) => c === 'apply').length === 2),
    );
  });

  it('records the build an install took to, until the builder dismisses it', () => {
    state.write((ctx) => {
      setAppSetting(ctx, SELF_UPDATE_APPLYING_KEY, { head: RUNNING, commit: RUNNING });
    });
    const update = make();
    update.settle();
    expect(update.status().updatedTo).toBe(RUNNING);
    // A later start still says it, until dismissed.
    expect(make().status().updatedTo).toBe(RUNNING);
    update.dismissUpdated();
    expect(update.status().updatedTo).toBeNull();
  });
});

describe('a drain past its limit', () => {
  it('installs over lanes but not over a running gate, which it names, until the gate ends', async () => {
    world.busy = 2;
    world.gates = [{ label: 'batch “Add billing”' }];
    const update = make();
    expect(await update.tick()).toBe('busy');
    clock.advance(WAIT_LIMIT_MS);
    expect(await update.tick()).toBe('draining');
    clock.advance(10 * 60_000);
    expect(await update.tick()).toBe('draining');
    expect(world.calls).not.toContain('apply');
    clock.advance(STATUS_HYSTERESIS_MS);
    expect(
      statusService
        .current()
        .lines.map((line) => line.line)
        .join('\n'),
    ).toContain('Add billing');

    world.gates = [];
    expect(await update.tick()).toBe('applying');
    expect(world.calls).toContain('apply');

    // Install Now during a drain does not wait out the limit, though a running gate still finishes.
    world.calls = [];
    world.gates = [{ label: 'batch “Add billing”' }];
    const asked = make();
    expect(await asked.tick()).toBe('busy');
    clock.advance(WAIT_LIMIT_MS);
    expect(await asked.tick()).toBe('draining');
    asked.installNow();
    // The check Install Now starts is under way until it answers something other than 'working'.
    await waitForAsync(async () => (await asked.tick()) === 'draining');
    expect(world.calls).not.toContain('apply');
    world.gates = [];
    expect(await asked.tick()).toBe('applying');
  });
});

describe('merges of one window install together', () => {
  /** The last install finished `agoMs` ago. */
  function installedAgo(agoMs: number): void {
    state.write((ctx) => {
      setAppSetting(ctx, SELF_UPDATE_INSTALLED_AT_KEY, clock.now().getTime() - agoMs);
    });
  }
  const lines = () => statusService.current().lines.map((line) => line.line);

  it('installs at once when nothing runs, and records the install so the next window counts from it', async () => {
    installedAgo(60_000);
    expect(await make().tick()).toBe('applying');

    state.write((ctx) => {
      setAppSetting(ctx, SELF_UPDATE_APPLYING_KEY, { head: RUNNING, commit: RUNNING });
    });
    make().settle();
    expect(getAppSetting(state.db, SELF_UPDATE_INSTALLED_AT_KEY)).toBe(clock.now().getTime());
  });

  it('holds nothing before the window ends, says until when, and drains once it has', async () => {
    installedAgo(10 * 60_000);
    world.busy = 2;
    const update = make();
    expect(await update.tick()).toBe('busy');
    // The builder's own wait limit has long run out, but the window has not.
    clock.advance(WAIT_LIMIT_MS + 5 * 60_000);
    expect(await update.tick()).toBe('busy');
    expect(world.calls).not.toContain('drain');
    expect(lines().join('\n')).toContain('waits for a quiet moment until');

    clock.advance(UPDATE_WINDOW_MS);
    world.waitsOn = '“Add billing”';
    expect(await update.tick()).toBe('draining');
    expect(world.calls).toContain('drain');
    // The hold is said at once, not once it has lasted: what it waits on, and how to end it.
    expect(lines().join('\n')).toContain('“Add billing”');
    expect(lines().join('\n')).toContain('Install Now ends the wait');
    expect(lines().join('\n')).not.toContain('quiet moment');

    world.busy = 0;
    expect(await update.tick()).toBe('applying');
  });

  it('does not hold a staged fix for the daemon until the window ends', async () => {
    installedAgo(10 * 60_000);
    world.busy = 2;
    world.subjects = ['feat: a new view (#1)'];
    const feature = make();
    expect(await feature.tick()).toBe('busy');
    clock.advance(WAIT_LIMIT_MS);
    expect(await feature.tick()).toBe('busy');

    world.subjects = ['feat: a new view (#1)', 'fix(daemon): free a stuck lane (#2)'];
    const fix = make();
    expect(await fix.tick()).toBe('busy');
    // Running work still gets the builder's own wait before the factory drains.
    clock.advance(WAIT_LIMIT_MS);
    expect(await fix.tick()).toBe('draining');
    expect(world.subjectsAsked.at(-1)).toEqual([RUNNING, NEW]);
  });

  it('does not drain or install while a pass copy is on its way to ready, and goes on once it is or the wait runs out', async () => {
    world.busy = 2;
    world.copies = 1;
    const update = make();
    expect(await update.tick()).toBe('busy');
    clock.advance(COPY_WAIT_MAX_MS - 60_000);
    expect(await update.tick()).toBe('busy');
    expect(world.calls).not.toContain('drain');

    world.copies = 0;
    expect(await update.tick()).toBe('draining');
    expect(world.calls).toContain('drain');

    // A copy that never gets to ready holds the update only for the cap.
    world.busy = 0;
    world.copies = 1;
    const stuck = make();
    expect(await stuck.tick()).toBe('busy');
    clock.advance(COPY_WAIT_MAX_MS);
    expect(await stuck.tick()).toBe('applying');
  });

  it('releases a drain held up by a gate at its cap, and drains again a window later', async () => {
    world.busy = 2;
    world.gates = [{ label: 'batch “Add billing”' }];
    const update = make();
    await update.tick();
    clock.advance(WAIT_LIMIT_MS);
    expect(await update.tick()).toBe('draining');
    clock.advance(DRAIN_HOLD_CAP_MS - 60_000);
    expect(await update.tick()).toBe('draining');

    clock.advance(60_000);
    expect(await update.tick()).toBe('busy');
    expect(world.calls).toContain('undrain');
    expect(world.drainedSince).toBeNull();
    expect(world.calls).not.toContain('apply');

    clock.advance(UPDATE_WINDOW_MS - 60_000);
    expect(await update.tick()).toBe('busy');
    clock.advance(60_000);
    expect(await update.tick()).toBe('draining');

    world.busy = 0;
    expect(await update.tick()).toBe('applying');
  });

  it('drains once the wait limit has run for a build whose install failed to start and is tried again', async () => {
    world.apply = () => ({ ok: false, step: 'start-install', message: 'spawn failed' });
    const update = make();
    expect(await update.tick()).toBe('failed');

    // Try Again, with work now mid-session: the staged build waits again, from here.
    update.retry();
    world.busy = 2;
    expect(await update.tick()).toBe('busy');
    clock.advance(WAIT_LIMIT_MS);
    expect(await update.tick()).toBe('draining');
  });
});

describe('a build that fails', () => {
  beforeEach(() => {
    world.stage = () =>
      Promise.resolve({
        ok: false,
        step: 'verify-checksum',
        message: 'checksum mismatch for 10db.dmg',
      });
  });

  it('raises one card naming the step, and installs nothing', async () => {
    const update = make();
    expect(await update.tick()).toBe('failed');
    const [card, ...rest] = cards();
    expect(rest).toEqual([]);
    expect(card?.title).toContain('checking the download');
    expect(card?.body).toContain('checksum mismatch for 10db.dmg');
    expect(card?.body).toContain(RUNNING.slice(0, 12));
    expect(card?.body).toContain('make rollback-app');
    expect(world.calls).toEqual(['stage']);
  });

  it('after macOS refuses the swap, waits for the builder instead of quitting for every newer build', async () => {
    world.stage = () => Promise.resolve(STAGED_OK);
    const update = make();
    await update.tick();
    // The install quit the app and started the old one again: a new daemon settles what it left.
    world.status = {
      ok: false,
      step: 'replace-app',
      message: 'macOS did not let the update replace 10db.',
      commit: NEW,
    };
    const restarted = make();
    restarted.settle();
    expect(deciders()).toEqual(['builder']);
    expect(cards()[0]?.title).toContain('blocked by macOS');

    world.calls = [];
    world.head = 'f'.repeat(40);
    expect(await restarted.tick()).toBe('failed-before');
    expect(world.calls).toEqual([]);

    restarted.retry();
    await restarted.tick();
    expect(world.calls).toContain('apply');
  });

  it('raises no second card for the same commit however often it checks', async () => {
    const update = make();
    await update.tick();
    expect(await update.tick()).toBe('failed-before');
    expect(await update.tick()).toBe('failed-before');
    expect(world.calls).toEqual(['stage']);
    expect(cards()).toHaveLength(1);
  });

  it('is a status that asks only after a day, and becomes the builder’s ask at the third failed install in a row', async () => {
    const update = make();
    await update.tick();
    const [first] = cards();
    expect(first?.detail).toMatchObject({
      decider: 'rule',
      statusEscalation: { afterMs: 24 * 60 * 60_000 },
    });

    for (const head of ['2', '3']) {
      world.head = head.repeat(40);
      expect(await update.tick()).toBe('failed');
    }
    expect(deciders()).toEqual(['builder', 'rule', 'rule']);
    expect(
      cards()
        .find((c) => c.detail?.['decider'] === 'builder')
        ?.options.map((o) => o.label),
    ).toEqual(['Try Again']);
  });

  it('asks nobody when one failed install is followed by one that took', async () => {
    const update = make();
    await update.tick();
    // The next install took: the app came back running the commit it was installing, which ends the streak.
    state.write((ctx) => {
      setAppSetting(ctx, SELF_UPDATE_APPLYING_KEY, { head: RUNNING, commit: RUNNING });
    });
    update.settle();
    world.stage = () =>
      Promise.resolve({ ok: false, step: 'download', message: 'the download was cut off' });
    for (const head of ['2', '3']) {
      world.head = head.repeat(40);
      await update.tick();
    }
    expect(deciders()).not.toContain('builder');
  });

  it('never asks about a failure of the look at GitHub', async () => {
    world.stage = () =>
      Promise.resolve({ ok: false, step: 'find-commit', message: 'no CI run for main' });
    const update = make();
    for (const head of ['1', '2', '3', '4']) {
      world.head = head.repeat(40);
      await update.tick();
    }
    const open = cards();
    expect(deciders()).toEqual(['rule', 'rule', 'rule', 'rule']);
    expect(open.every((card) => card.detail?.['statusEscalation'] === undefined)).toBe(true);
  });
});

describe('a GitHub server error while looking for the build', () => {
  const OLDER = 'e'.repeat(40);
  const UNBUILT_RECHECK_MS = 5 * 60_000;
  const HTTP_502 = 'gh could not ask GitHub about main: gh: Server Error (HTTP 502).';
  const lookFailed = (step: string, kept?: true, message = HTTP_502): StageResult => ({
    ok: false,
    step,
    message,
    ...(kept === true ? { kept } : {}),
  });

  it.each([
    ['find-commit', HTTP_502, 'HTTP 502'],
    ['find-build', HTTP_502, 'HTTP 502'],
    ['find-release', 'curl: (6) Could not resolve host: github.com', 'Could not resolve host'],
  ])(
    'is an unavailable check at %s with no kept build: no failure, no card, no drain, and the same head stages on the next check',
    async (step, message, shown) => {
      world.busy = 1;
      world.stage = () => Promise.resolve(lookFailed(step, undefined, message));
      const update = make();
      expect(await update.tick()).toBe('unreachable');
      expect(world.calls).toEqual(['stage']);
      expect(cards()).toEqual([]);
      expect(update.status().problem?.kind).toBe('unreachable');
      expect(update.status().problem?.message).toContain(shown);
      expect(update.status().waitingSince).toBeNull();

      world.stage = () => Promise.resolve(STAGED_OK);
      world.busy = 0;
      expect(await update.tick()).toBe('applying');
      expect(world.calls).toEqual(['stage', 'stage', 'pause', 'apply']);
      expect(update.status().problem).toBeNull();
    },
  );

  it("forgets a previous stage the look lost, installs nothing, and keeps the builder's request", async () => {
    world.automatic = false;
    world.stage = () => Promise.resolve({ ...STAGED_OK, commit: OLDER });
    const update = make();
    expect(await update.tick()).toBe('ready');
    expect(update.status().readyCommit).toBe(OLDER);

    world.stage = () => Promise.resolve(lookFailed('find-build'));
    update.installNow();
    await waitForAsync(async () => (await update.tick()) === 'unreachable');
    expect(update.status().readyCommit).toBeNull();
    expect(update.status().installRequested).toBe(true);
    expect(update.status().waitingSince).toBeNull();
    expect(world.calls).not.toContain('apply');
    expect(cards()).toEqual([]);

    world.stage = () => Promise.resolve(STAGED_OK);
    expect(await update.tick()).toBe('applying');
    expect(world.calls).toContain('apply');
  });

  it('leaves a confirmed kept build as it was', async () => {
    world.automatic = false;
    world.stage = () => Promise.resolve({ ...STAGED_OK, commit: OLDER });
    const update = make();
    expect(await update.tick()).toBe('ready');
    clock.advance(UNBUILT_RECHECK_MS);

    world.stage = () => Promise.resolve(lookFailed('find-build', true));
    expect(await update.tick()).toBe('ready');
    expect(update.status().readyCommit).toBe(OLDER);
    expect(cards()).toEqual([]);
  });

  it('still latches a failure after the look, whatever its words', async () => {
    world.stage = () =>
      Promise.resolve({
        ok: false,
        step: 'download',
        message: 'gh: Server Error (HTTP 502).',
      });
    const update = make();
    expect(await update.tick()).toBe('failed');
    expect(await update.tick()).toBe('failed-before');
    expect(cards()).toHaveLength(1);
  });

  it('still latches a look failure that is not a GitHub server error', async () => {
    world.stage = () =>
      Promise.resolve({ ok: false, step: 'find-commit', message: 'no CI run for main' });
    expect(await make().tick()).toBe('failed');
    expect(cards()).toHaveLength(1);
  });
});

describe('a staged build whose install did not start', () => {
  it('waits again from the moment the builder tries it again, and drains once that wait runs out', async () => {
    world.apply = () => ({ ok: false, step: 'start-install', message: 'no install script' });
    const update = make();
    expect(await update.tick()).toBe('failed');

    world.busy = 1;
    clock.advance(60_000);
    update.retry();
    // Read before any check: a null here is what Settings words as a build never fetched.
    const retriedAt = clock.now();
    expect(update.status().waitingSince).toEqual(retriedAt);

    expect(await update.tick()).toBe('busy');
    clock.advance(WAIT_LIMIT_MS);
    expect(await update.tick()).toBe('draining');
    expect(update.status().waitingSince).toEqual(retriedAt);
  });
});

describe('a failed update that a later install made moot', () => {
  const LATER = 'c'.repeat(40);
  const NEWER_STILL = 'd'.repeat(40);

  beforeEach(() => {
    world.stage = () =>
      Promise.resolve({ ok: false, step: 'download', message: 'the download was cut off' });
  });

  /** The app on RUNNING sees main's head `head` fail to download: GitHub says only that head is ahead. */
  async function failedFor(head: string): Promise<void> {
    world.head = head;
    await make({
      isAhead: (_repo, base, ahead) => Promise.resolve(base === RUNNING && ahead === head),
    }).tick();
  }

  /** A daemon started on LATER, after the app was installed past the commit the card is for. */
  function startedOnLater(compare: (commit: string) => Promise<boolean>): SelfUpdate {
    world.head = LATER;
    return make({ runningCommit: LATER, isAhead: (_repo, base) => compare(base) });
  }

  it('closes the card on a later check once GitHub can say the running build is ahead, naming that build', async () => {
    await failedFor(NEW);
    expect(cards().map((card) => card.state)).toEqual([InboxState.Open]);

    let asks = 0;
    const update = startedOnLater(() => {
      asks += 1;
      return asks === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(true);
    });
    await update.closeInstalled();
    expect(cards().map((card) => card.state)).toEqual([InboxState.Open]);

    expect(await update.tick()).toBe('current');
    const [card, ...rest] = cards();
    expect(rest).toEqual([]);
    expect(card?.state).toBe(InboxState.Resolved);
    expect(JSON.stringify(card?.detail)).toContain(`${LATER.slice(0, 12)} is installed`);
  });

  it('leaves a failure raised for a commit past the running build open, and asks GitHub about it once', async () => {
    await failedFor(NEWER_STILL);
    expect(cards().map((card) => card.state)).toEqual([InboxState.Open]);
    let asks = 0;
    const update = make({
      runningCommit: LATER,
      headOf: () => Promise.resolve(LATER),
      isAhead: () => {
        asks += 1;
        return Promise.resolve(false);
      },
    });
    await update.closeInstalled();
    await update.tick();
    await update.tick();
    expect(cards().map((card) => card.state)).toEqual([InboxState.Open]);
    expect(asks).toBe(1);
  });
});

describe('after make rollback-app', () => {
  /** A daemon started on RUNNING after the builder rolled back from NEW. */
  function rolledBack(): SelfUpdate {
    world.rolledBackFrom = NEW;
    const update = make();
    update.settle();
    return update;
  }

  it('installs nothing for the head of main it rolled back from', async () => {
    const update = rolledBack();
    expect(await update.tick()).toBe('rolled-back');
    expect(await update.tick()).toBe('rolled-back');
    expect(world.calls).toEqual(['clear-rollback']);
    expect(cards()).toEqual([]);
  });
});
