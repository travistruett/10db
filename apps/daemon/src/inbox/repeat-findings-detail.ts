import { z } from 'zod';

/**
 * The `detail` key of the card: how many rounds of review it covers and the findings still open, so a
 * later task that names the same findings closes it (`resolveCoveredFindingCards`).
 */
export const REPEAT_FINDINGS_DETAIL = 'findingsRepeat';

export const RepeatFindingsDetail = z.object({
  rounds: z.number().int().min(1),
  /** The criterion `insertRetryLimitFollowUp` writes for each finding, which a later task repeats to name it. */
  criteria: z.array(z.string()),
});
export type RepeatFindingsDetail = z.infer<typeof RepeatFindingsDetail>;

/** What the builder can say; the card closes on any of them, and nothing more is filed. */
export const RepeatFindingsChoice = { LeaveIt: 'Leave It' } as const;

/** The criterion a retry-limit follow-up carries for a finding. */
export const fixedCriterion = (text: string): string => `Fixed: ${text}`;
