import { LandingProtection } from '@10db/contracts';
import { z } from 'zod';

// How a base branch makes pull requests land, from the three reads GitHub offers of its rules. Pure:
// `gh.ts` does the reading and hands each answer's text here, or null for a read that failed.

/** `GET /repos/{repo}/rules/branches/{branch}`: the rules of every ruleset that applies to the branch. */
const RulesView = z.array(
  z.looseObject({
    type: z.string(),
    parameters: z
      .looseObject({ strict_required_status_checks_policy: z.boolean().nullish() })
      .nullish(),
  }),
);

/** `GET /repos/{repo}/branches/{branch}`: whether the branch has classic protection, and its checks' level. */
const BranchView = z.looseObject({
  protected: z.boolean(),
  protection: z
    .looseObject({
      required_status_checks: z.looseObject({ enforcement_level: z.string().nullish() }).nullish(),
    })
    .nullish(),
});

/** `GET /repos/{repo}/branches/{branch}/protection/required_status_checks`. */
const ClassicChecksView = z.looseObject({ strict: z.boolean() });

export interface LandingReads {
  readonly rules: string | null;
  readonly branch: string | null;
  /** Undefined while it was not read, which `classicChecksNeeded` says when it need not be. */
  readonly classicChecks?: string | null | undefined;
}

function parsed<T>(schema: z.ZodType<T>, text: string | null | undefined): T | null {
  if (text === null || text === undefined) return null;
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Whether the branch's classic protection requires status checks, and so whether its own read is
 * worth making: a branch with no protection, or with its checks off, has no strict setting to read.
 */
export function classicChecksNeeded(branch: string | null): boolean {
  const view = parsed(BranchView, branch);
  if (!view?.protected) return false;
  // A protected branch whose view doesn't say its checks are off may have them, so its own read decides.
  return view.protection?.required_status_checks?.enforcement_level !== 'off';
}

/** True or false when the classic protection says, null when it can't be read. */
function classicStrict(reads: LandingReads): boolean | null {
  const view = parsed(BranchView, reads.branch);
  if (view === null) return null;
  if (!classicChecksNeeded(reads.branch)) return false;
  const checks = parsed(ClassicChecksView, reads.classicChecks);
  return checks === null ? null : checks.strict;
}

/**
 * A merge queue beats up-to-date branches, which beat neither. A read that failed makes the answer
 * `unknown` unless what was read already settles it.
 */
export function landingProtectionOf(reads: LandingReads): LandingProtection {
  const rules = parsed(RulesView, reads.rules);
  if (rules?.some((rule) => rule.type === 'merge_queue') === true)
    return LandingProtection.MergeQueue;
  const strictRule = rules?.some(
    (rule) =>
      rule.type === 'required_status_checks' &&
      rule.parameters?.strict_required_status_checks_policy === true,
  );
  if (strictRule === true) return LandingProtection.UpToDate;
  const classic = classicStrict(reads);
  if (classic === true) return LandingProtection.UpToDate;
  return rules === null || classic === null ? LandingProtection.Unknown : LandingProtection.None;
}
