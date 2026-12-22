import { OnboardingRowState, OnboardingState, OnboardingStep } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { initialRows, OnboardingRecord, runDto, withRow } from './run-record';

const STARTED = '2026-12-10T15:27:04.000Z';
const ENDED = '2026-12-10T15:32:21.000Z';
const DAYS_LATER = new Date('2026-12-21T16:00:00.000Z');

describe('runDto', () => {
  it('shows no step still working once a run ended, and stops its clock there', () => {
    // As a repair left it: it got past the copy it began on, then failed at the start.
    const rows = [
      [OnboardingStep.Read, OnboardingRowState.Passed, STARTED],
      [OnboardingStep.Copy, OnboardingRowState.Fixing, STARTED],
      [OnboardingStep.Start, OnboardingRowState.Failed, null],
    ] as const;
    const record = OnboardingRecord.parse({
      projectId: 'prj_01a1ae20-e537-742e-8506-b7098163c738',
      state: OnboardingState.Failed,
      why: 'pass',
      attempt: 1,
      background: false,
      repairAllowed: true,
      startedAt: STARTED,
      endedAt: ENDED,
      baseSha: null,
      sha: null,
      facts: [],
      rows: rows.reduce(
        (all, [step, state, startedAt]) => withRow(all, step, { state, startedAt }),
        initialRows(STARTED),
      ),
      draft: {},
      branchChanges: [],
      variant: null,
      proof: null,
      failure: { step: OnboardingStep.Start, sentence: '', tail: '', repairBlocked: null },
      repair: null,
      commit: null,
      wait: null,
    });

    const copy = runDto(record, DAYS_LATER).rows.find((row) => row.step === OnboardingStep.Copy);

    expect(copy).toMatchObject({ state: OnboardingRowState.Passed, elapsedMs: 317_000 });
  });
});
