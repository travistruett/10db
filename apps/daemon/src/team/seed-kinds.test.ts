import { StepRole } from '@10db/contracts';
import { createTestStore, listKinds, patchKind, setAppSetting } from '@10db/db';
import { readDefaultPersonas } from '@10db/harness';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { seedTeam } from './seed';
import { KINDS_UI_QA_SEEDED_KEY } from './seed-kinds';

let close: (() => void) | undefined;
afterEach(() => close?.());

// Value: protects=the UI kind carrying its QA step once for an install seeded before it, and the builder's
// later removal of it staying; fails_when=a restart puts the step back or an old install never gets it;
// why_new=one-time seeding migration; no_claim=the step runs.
describe('the UI kind gets its QA step once', () => {
  it('adds it to an install that seeded the kind without one, then leaves the builder alone', () => {
    const test = createTestStore();
    close = test.close;
    const state = createStateStore(test.store, createEventBus());
    const addsOf = () => listKinds(test.store.db).find((k) => k.key === 'ui')?.addsSteps;
    seedTeam(state, readDefaultPersonas());
    expect(addsOf()).toEqual([StepRole.Qa]);

    // An install from before: the kind has no steps and the migration has not run.
    state.write((ctx) => {
      const ui = listKinds(ctx.tx).find((k) => k.key === 'ui');
      if (ui === undefined) throw new Error('no ui kind');
      patchKind(ctx, ui.id, { addsSteps: [] });
      setAppSetting(ctx, KINDS_UI_QA_SEEDED_KEY, false);
    });
    seedTeam(state, readDefaultPersonas());
    expect(addsOf()).toEqual([StepRole.Qa]);

    // The builder clears it; a restart does not put it back.
    state.write((ctx) => {
      const ui = listKinds(ctx.tx).find((k) => k.key === 'ui');
      if (ui === undefined) throw new Error('no ui kind');
      patchKind(ctx, ui.id, { addsSteps: [] });
    });
    seedTeam(state, readDefaultPersonas());
    expect(addsOf()).toEqual([]);
  });
});
