import { z } from 'zod';

type ValueOf<T> = T[keyof T];

/** Who checks an acceptance criterion. */
export const CriterionVerifier = {
  Judge: 'judge',
  PullRequestChecks: 'pull_request_checks',
  TenDbMeasures: 'ten_db_measures',
  Builder: 'builder',
  Nobody: 'nobody',
} as const;
export type CriterionVerifier = ValueOf<typeof CriterionVerifier>;

/** When a criterion is checked. */
export const CriterionPhase = {
  Run: 'run',
  Landing: 'landing',
  AfterLanding: 'after_landing',
} as const;
export type CriterionPhase = ValueOf<typeof CriterionPhase>;

/** Who checks one criterion and when: advice shown on the task, never a block. */
export const CriterionMark = z.object({
  criterion: z.string().min(1),
  verifier: z.enum(CriterionVerifier),
  phase: z.enum(CriterionPhase),
  why: z.string().min(1).max(200),
  by: z.enum(['rules', 'judge']),
});
export type CriterionMark = z.infer<typeof CriterionMark>;

/** The reason on a mark whose criterion the judge has yet to read. */
export const NOT_CLASSIFIED_YET = 'not classified yet';

/** The reason on a mark made while no judge can read the criterion: the builder reads it. */
export const NO_JUDGE_WHY = 'no decisions judge: you read it';

/** The reason an earlier unplaced mark carried while no judge was ready; read as "no decisions judge" now. */
export const UNREAD_DURING_RUN_WHY = 'no judge classified it: read during the run';
