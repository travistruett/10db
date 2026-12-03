import {
  createTestStore,
  findOpenByFoldKey,
  getWorkstreamRow,
  insertEvidence,
  insertTask,
  insertWorkstream,
  seedProject,
  type Store,
} from '@10db/db';
import {
  CARD_NO_PUSH,
  EvidenceKind,
  shouldNotifyOpened,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { SymptomKind } from './cause-detail';
import { causeFor } from './cause';
import {
  attachToGateCrashCause,
  closeGateCrashCause,
  crashedFoldKey,
  gateCrashKey,
  type GateCrashSymptom,
} from './gate-crash-cause';
import { attachCrashedPeers } from './gate-crash-peers';
import { closeEndedGateCrashes } from './gate-crash-sweep';
import { flagFailedRun, openFailedCardFor } from './failed-card';

let close: () => void;
let store: Store;
let clock: ManualClock;
let projectId: ProjectId;
let run: WorkstreamId;
beforeEach(() => {
  clock = new ManualClock(new Date('2026-12-02T10:00:00.000Z'));
  ({ store, close } = createTestStore(() => clock.now()));
  projectId = seedProject(store, { name: 'Ampsio' }).id;
  const task = store.write((ctx) =>
    insertTask(ctx, projectId, {
      title: 'T',
      description: '',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    }),
  ).value;
  run = store.write((ctx) =>
    insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
  ).value.id;
});
afterEach(() => {
  close();
});

const card = () => findOpenByFoldKey(store.db, projectId, gateCrashKey(projectId));

const crash = (id: string): GateCrashSymptom => ({
  foldKey: crashedFoldKey(id),
  line: `"Task ${id}": server conn crashed?`,
});

function attach(symptom: GateCrashSymptom, open = true) {
  return store.write((ctx) =>
    attachToGateCrashCause(ctx, projectId, symptom, { open, crashLabel: 'server conn crashed?' }),
  ).value;
}

function gateRun(exitCode: number): void {
  store.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run,
      kind: EvidenceKind.Gate,
      command: 'make check',
      exitCode,
      summary: 'gate',
      logPath: null,
      commitShas: [],
    }),
  );
}

const sweep = (): number => store.write((ctx) => closeEndedGateCrashes(ctx)).value;

describe('a gate that keeps crashing the same way is one card per project', () => {
  it('opens on the first crash line, takes a second run as a line, recommends Run Gate Again, and closes after two passing gates', () => {
    expect(attach(crash('1'))).toBe('opened');
    expect(card()?.body).toContain('"Task 1": server conn crashed?');
    expect(attach(crash('2'), false)).toBe('attached');
    // A repeat of the same run changes nothing; the same run's new line replaces its old one.
    expect(attach(crash('2'), false)).toBe('attached');
    expect(card()?.title).toBe("Ampsio's gate keeps crashing: server conn crashed? (2 runs)");
    expect(card()?.options[0]?.label).toBe('Run Gate Again');
    expect(card()?.recommendation).toBe('Run Gate Again');

    clock.advance(60_000);
    gateRun(1);
    gateRun(0);
    expect(sweep()).toBe(0);
    clock.advance(60_000);
    gateRun(0);
    expect(sweep()).toBe(1);
    expect(card()).toBeUndefined();
  });

  it('routes a crash symptom through the cause seam, and a reopen within a day is not pushed', () => {
    const symptom = { kind: SymptomKind.GateCrash, ...crash('1') };
    expect(store.write((ctx) => causeFor(ctx, projectId, symptom)).value).toBeNull();
    attach(crash('1'));
    expect(store.write((ctx) => causeFor(ctx, projectId, symptom)).value?.isNew).toBe(false);
    const first = card();
    expect(first && shouldNotifyOpened(first)).toBe(true);

    store.write((ctx) => {
      closeGateCrashCause(ctx, projectId, 'two checks passed');
    });
    clock.advance(60 * 60_000);
    attach(crash('3'));
    const again = card();
    expect(again?.detail?.[CARD_NO_PUSH]).toBe(true);
    expect(again && shouldNotifyOpened(again)).toBe(false);

    store.write((ctx) => {
      closeGateCrashCause(ctx, projectId, 'two checks passed');
    });
    clock.advance(25 * 60 * 60_000);
    attach(crash('4'));
    expect(card()?.detail?.[CARD_NO_PUSH]).toBeUndefined();
  });

  it('counts a run that crashed twice before the card opened, and takes its failed card onto the cause', () => {
    const failed = store.write((ctx) => getWorkstreamRow(ctx.tx, run)).value;
    store.write((ctx) => {
      flagFailedRun(ctx, failed, { body: 'The check crashed again and no other run hit it.' });
    });
    expect(openFailedCardFor(store.db, failed)).toBeDefined();

    // The second run's crash opens the card, and names the first run among those it crashed.
    store.write((ctx) => {
      attachToGateCrashCause(ctx, projectId, crash('2'), {
        open: true,
        crashLabel: 'server conn crashed?',
      });
      attachCrashedPeers(ctx, projectId, [run]);
    });
    expect(card()?.title).toBe("Ampsio's gate keeps crashing: server conn crashed? (2 runs)");
    expect(card()?.body).toContain('"T": server conn crashed?');
    expect(openFailedCardFor(store.db, failed)).toBeUndefined();

    // A run with no failed card is not on the card, and naming the first again changes nothing.
    store.write((ctx) => {
      attachCrashedPeers(ctx, projectId, [run]);
    });
    expect(card()?.title).toBe("Ampsio's gate keeps crashing: server conn crashed? (2 runs)");
  });
});
