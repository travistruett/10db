import { OnboardingRunDto, OnboardingState, OnboardingStopReason } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { onboardingEndedWords } from './notify-onboarding';

const failedRun = (sentence: string, stopReason?: OnboardingStopReason): OnboardingRunDto =>
  OnboardingRunDto.parse({
    projectId: 'prj_01a263e8-3d1f-7654-9eeb-223dc66c3b7a',
    state: OnboardingState.Failed,
    why: 'work_it_out',
    attempt: 1,
    background: true,
    repairAllowed: false,
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: '2026-01-01T00:01:00.000Z',
    baseSha: null,
    sha: null,
    facts: [],
    rows: [],
    draft: {},
    branchChanges: [],
    variant: null,
    proof: null,
    failure: { step: 'start', sentence, tail: '', repairBlocked: null, stopReason },
    repair: null,
    commit: null,
    wait: null,
  });

describe('onboardingEndedWords', () => {
  it('says nothing for a run with a stop reason, and tells any other failure whatever it says', () => {
    expect(
      onboardingEndedWords(failedRun('Setup was halted.', OnboardingStopReason.ByYou), 'amber'),
    ).toBeNull();
    expect(onboardingEndedWords(failedRun('You stopped it twice.'), 'amber')?.body).toBe(
      'You stopped it twice.',
    );
  });
});
