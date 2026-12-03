import { z } from 'zod';

/** What a gate run said of a commit on a base line. */
export const BaseVerdict = { Red: 'red', Green: 'green' } as const;
export type BaseVerdict = (typeof BaseVerdict)[keyof typeof BaseVerdict];
export const BaseVerdictSchema = z.enum([BaseVerdict.Red, BaseVerdict.Green]);

/** Which gate run a base verdict was read from. */
export const VerdictSource = {
  /** A gate that ran on a clean tree in the project's shared folder, at its HEAD. */
  Gate: 'gate',
  /** A copy's landing gate that passed: the base is at the landed commit. */
  Landing: 'landing',
  /** Two unrelated runs failed the same way on bases that share a commit. */
  TwoRuns: 'two_runs',
  /** A held run gated again on a new base. */
  HeldRun: 'held_run',
} as const;
export type VerdictSource = (typeof VerdictSource)[keyof typeof VerdictSource];
export const VerdictSourceSchema = z.enum([
  VerdictSource.Gate,
  VerdictSource.Landing,
  VerdictSource.TwoRuns,
  VerdictSource.HeldRun,
]);
