import { VerifyStep, type AppVerdict } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { passVerdictBlocksEveryRoute } from './pass-verdict';

const verdict = (failed: VerifyStep): AppVerdict => ({
  failed,
  problem: 'failed',
  exitCode: null,
  tail: '',
  route: '/settings',
  elapsedMs: 1,
  sha: 'abc',
  at: '2026-12-15T00:00:00.000Z',
});

describe('pass picture blocking', () => {
  it('keeps app and sign-in failures global but lets a sibling try after a route failure', () => {
    expect(passVerdictBlocksEveryRoute(verdict(VerifyStep.AppStart))).toBe(true);
    expect(passVerdictBlocksEveryRoute(verdict(VerifyStep.SignInCommand))).toBe(true);
    expect(passVerdictBlocksEveryRoute(verdict(VerifyStep.PageNotFound))).toBe(false);
    expect(passVerdictBlocksEveryRoute(verdict(VerifyStep.Picture))).toBe(false);
  });
});
