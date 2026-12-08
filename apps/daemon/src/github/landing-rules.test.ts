import { LandingProtection } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { classicChecksNeeded, landingProtectionOf, type LandingReads } from './landing-rules';

// GitHub's answers as the probe recorded them, and the shapes its documentation gives.
const FREE_PLAN_BRANCH =
  '{"protected":false,"protection":{"enabled":false,"required_status_checks":{"checks":[],"contexts":[],"enforcement_level":"off"}}}';
const PROTECTED_CHECKS_ON =
  '{"protected":true,"protection":{"enabled":true,"required_status_checks":{"enforcement_level":"non_admins","contexts":["build"],"checks":[{"context":"build","app_id":null}]}}}';
const PROTECTED_REVIEWS_ONLY =
  '{"protected":true,"protection":{"enabled":true,"required_status_checks":{"enforcement_level":"off","checks":[],"contexts":[]}}}';
const PROTECTED_NO_CHECKS_BLOCK = '{"protected":true,"protection":{"enabled":true}}';
const QUEUE = '[{"type":"merge_queue","parameters":{"merge_method":"SQUASH"}}]';
const STRICT_RULE =
  '[{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true,"required_status_checks":[{"context":"build"}]}}]';
const LOOSE_RULE =
  '[{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":false,"required_status_checks":[{"context":"build"}]}}]';

const UNPROTECTED_BRANCH = '{"protected":false}';

describe('landingProtectionOf', () => {
  const table: readonly (readonly [string, LandingReads, LandingProtection])[] = [
    [
      'a merge queue rule',
      { rules: QUEUE, branch: UNPROTECTED_BRANCH },
      LandingProtection.MergeQueue,
    ],
    [
      'a queue beats strict checks in another ruleset',
      { rules: `[${QUEUE.slice(1, -1)},${STRICT_RULE.slice(1, -1)}]`, branch: UNPROTECTED_BRANCH },
      LandingProtection.MergeQueue,
    ],
    [
      'a strict ruleset',
      { rules: STRICT_RULE, branch: UNPROTECTED_BRANCH },
      LandingProtection.UpToDate,
    ],
    [
      'a strict ruleset when the branch read failed',
      { rules: STRICT_RULE, branch: null },
      LandingProtection.UpToDate,
    ],
    [
      'a ruleset that is not strict',
      { rules: LOOSE_RULE, branch: UNPROTECTED_BRANCH },
      LandingProtection.None,
    ],
    [
      'no rules and no protection',
      { rules: '[]', branch: FREE_PLAN_BRANCH },
      LandingProtection.None,
    ],
    [
      'classic protection with strict checks',
      {
        rules: '[]',
        branch: PROTECTED_CHECKS_ON,
        classicChecks: '{"strict":true,"contexts":["build"]}',
      },
      LandingProtection.UpToDate,
    ],
    [
      'classic protection with loose checks',
      { rules: '[]', branch: PROTECTED_CHECKS_ON, classicChecks: '{"strict":false}' },
      LandingProtection.None,
    ],
    [
      'classic protection with its checks off needs no read of them',
      { rules: '[]', branch: PROTECTED_REVIEWS_ONLY },
      LandingProtection.None,
    ],
    [
      'classic checks that could not be read',
      { rules: '[]', branch: PROTECTED_CHECKS_ON, classicChecks: null },
      LandingProtection.Unknown,
    ],
    [
      'a free-plan private repository: rules refused, branch unprotected',
      { rules: null, branch: FREE_PLAN_BRANCH },
      LandingProtection.Unknown,
    ],
    [
      'protected with no checks block, whose checks endpoint says strict',
      { rules: '[]', branch: PROTECTED_NO_CHECKS_BLOCK, classicChecks: '{"strict":true}' },
      LandingProtection.UpToDate,
    ],
    [
      'protected with no checks block, whose checks endpoint is refused',
      { rules: '[]', branch: PROTECTED_NO_CHECKS_BLOCK, classicChecks: null },
      LandingProtection.Unknown,
    ],
    ['nothing could be read', { rules: null, branch: null }, LandingProtection.Unknown],
    [
      'an answer that is not JSON',
      { rules: 'Not Found', branch: UNPROTECTED_BRANCH },
      LandingProtection.Unknown,
    ],
  ];
  it.each(table)('%s', (_name, reads, expected) => {
    expect(landingProtectionOf(reads)).toBe(expected);
  });

  it('asks for the classic checks only where the branch has them on', () => {
    expect(classicChecksNeeded(PROTECTED_CHECKS_ON)).toBe(true);
    expect(classicChecksNeeded(PROTECTED_REVIEWS_ONLY)).toBe(false);
    expect(classicChecksNeeded(PROTECTED_NO_CHECKS_BLOCK)).toBe(true);
    expect(classicChecksNeeded(FREE_PLAN_BRANCH)).toBe(false);
    expect(classicChecksNeeded(null)).toBe(false);
  });
});
