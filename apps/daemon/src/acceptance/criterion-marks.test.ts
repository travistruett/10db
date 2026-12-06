import { CriterionPhase, CriterionVerifier } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { markByJudge, markByRules, type VerifierCapabilities } from './criterion-marks';

const WITH_CHECKS: VerifierCapabilities = { pullRequestChecks: true, judgeReady: true };
const NO_CHECKS: VerifierCapabilities = { pullRequestChecks: false, judgeReady: true };

const placed = (criterion: string, caps = WITH_CHECKS): string | null => {
  const mark = markByRules(criterion, caps);
  return mark === null ? null : `${mark.verifier}/${mark.phase}`;
};

describe('markByRules', () => {
  it('places each criterion by the first row its words match', () => {
    const checks = 'The tests are green on its pull request';
    expect(placed(checks)).toBe(`${CriterionVerifier.PullRequestChecks}/${CriterionPhase.Landing}`);
    expect(placed(checks, NO_CHECKS)).toBe(
      `${CriterionVerifier.Builder}/${CriterionPhase.AfterLanding}`,
    );
    expect(placed('Flakes stay under 1% over the next 300 CI runs')).toBe(
      `${CriterionVerifier.Builder}/${CriterionPhase.AfterLanding}`,
    );
    expect(placed('The suite is no longer flaky on its pull request')).toBe(
      `${CriterionVerifier.Nobody}/${CriterionPhase.AfterLanding}`,
    );
    expect(placed('The query takes under 50 ms, measured on 1000 rows')).toBe(
      `${CriterionVerifier.Judge}/${CriterionPhase.Run}`,
    );
    expect(placed('The app opens on a real device without a crash')).toBe(
      `${CriterionVerifier.Builder}/${CriterionPhase.AfterLanding}`,
    );
    expect(placed('The title is trimmed before it is saved')).toBeNull();
  });

  it('keeps every why within the contract and names the QA checklist for hands-only proof', () => {
    const mark = markByRules('The app opens on a real device without a crash', WITH_CHECKS);
    expect(mark?.why.startsWith('on the QA checklist: ')).toBe(true);
    expect(mark?.why.length).toBeLessThanOrEqual(200);
    expect(mark?.by).toBe('rules');
  });
});

describe('markByJudge', () => {
  const c = 'The empty state feels friendly';
  const at = (p: { judgeable?: number; desk?: number; product?: number }): string => {
    const mark = markByJudge(c, p, 0.7);
    return `${mark.verifier}/${mark.phase}`;
  };

  it('reads the three answers in order and leaves anything else to the judge', () => {
    expect(at({ product: 0.9, desk: 0.9, judgeable: 0.1 })).toBe('builder/run');
    expect(at({ product: 0.2, desk: 0.8, judgeable: 0.3 })).toBe('builder/after_landing');
    expect(at({ product: 0.2, desk: 0.8, judgeable: 0.9 })).toBe('judge/run');
    expect(at({ product: 0.2, desk: 0.2, judgeable: 0.2 })).toBe('judge/run');
    expect(at({ desk: 0.9 })).toBe('judge/run');
    expect(at({})).toBe('judge/run');
  });
});
