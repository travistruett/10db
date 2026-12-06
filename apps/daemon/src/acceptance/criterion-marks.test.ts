import { CriterionPhase, CriterionVerifier } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  markByJudge,
  markByRules,
  revalidateMarks,
  type VerifierCapabilities,
} from './criterion-marks';

const WITH_CHECKS: VerifierCapabilities = {
  pullRequestChecks: true,
  judgeReady: true,
  ownedScope: null,
};
const NO_CHECKS: VerifierCapabilities = {
  pullRequestChecks: false,
  judgeReady: true,
  ownedScope: null,
};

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

describe('revalidateMarks', () => {
  const fresh = 'The title is trimmed before it is saved';
  const hands = 'The app opens on a real device without a crash';
  const judged = markByJudge(fresh, { product: 0.9 }, 0.7);
  const NO_JUDGE: VerifierCapabilities = {
    pullRequestChecks: true,
    judgeReady: false,
    ownedScope: null,
  };

  it('keeps the judge only while one is ready, and says what changed', () => {
    const none = revalidateMarks([judged], [fresh], NO_JUDGE);
    expect(none.marks.map((m) => `${m.verifier}/${m.phase}/${m.by}`)).toEqual([
      'builder/after_landing/rules',
    ]);
    expect(none.changed).toHaveLength(1);

    const back = revalidateMarks(none.marks, [fresh], WITH_CHECKS);
    expect(back.marks[0]?.why).toBe('not classified yet');
    expect(back.marks[0]?.verifier).toBe('judge');

    const same = revalidateMarks([judged], [fresh], WITH_CHECKS);
    expect(same.changed).toEqual([]);
    expect(same.marks).toEqual([judged]);
  });

  it('marks a criterion with none, remakes a rule mark and drops one the task no longer has', () => {
    const stale = {
      criterion: hands,
      verifier: CriterionVerifier.Builder,
      phase: CriterionPhase.AfterLanding,
      why: 'old words',
      by: 'rules' as const,
    };
    const gone = { ...judged, criterion: 'A criterion since removed' };
    const out = revalidateMarks([stale, gone], [hands, fresh], WITH_CHECKS);
    expect(out.marks.map((m) => m.criterion)).toEqual([hands, fresh]);
    expect(out.marks[0]?.why.startsWith('on the QA checklist: ')).toBe(true);
    expect(out.changed.map((m) => m.criterion)).toEqual([hands, fresh]);
  });
});
