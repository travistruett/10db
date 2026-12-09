import { z } from 'zod';
import { BriefKey } from './goals';
import { AccountId, SecondOpinionId, ShapeFindingId } from './ids';
import { ShapeFindingSeverity } from './shape';
import { Effort } from './states';

// A second opinion: the builder asks another model, on an account they pick, to review a session's work, poke
// holes in it or answer a question. The agent only drafts the brief; nothing is sent until the builder asks.

/** What the reviewer is asked to do. */
export const SecondOpinionLens = {
  Review: 'review',
  PokeHoles: 'poke_holes',
  Question: 'question',
} as const;
export type SecondOpinionLens = (typeof SecondOpinionLens)[keyof typeof SecondOpinionLens];

export const SecondOpinionState = {
  Draft: 'draft',
  Running: 'running',
  Done: 'done',
  Failed: 'failed',
  Cancelled: 'cancelled',
} as const;
export type SecondOpinionState = (typeof SecondOpinionState)[keyof typeof SecondOpinionState];

/** What else the builder ticked to send with the brief. */
export const SecondOpinionInclude = {
  Plan: 'plan',
  Mockups: 'mockups',
  Files: 'files',
  Repository: 'repository',
  Diff: 'diff',
  Conversation: 'conversation',
} as const;
export type SecondOpinionInclude = (typeof SecondOpinionInclude)[keyof typeof SecondOpinionInclude];

export const SecondOpinionFinding = z.object({
  severity: z.enum(ShapeFindingSeverity),
  text: z.string().min(1).max(2000),
  /** The plan row the finding is about, when it is about one. */
  rowKey: BriefKey.nullable(),
});
export type SecondOpinionFinding = z.infer<typeof SecondOpinionFinding>;

/** The body of a `second_opinion` conversation item, updated in place as the opinion moves. */
export const SecondOpinionBody = z.object({
  id: SecondOpinionId,
  state: z.enum(SecondOpinionState),
  lens: z.enum(SecondOpinionLens),
  question: z.string().max(2000).nullable(),
  /** May be empty in Draft; Ask needs at least one non-space character. */
  brief: z.string().max(8000),
  /** The builder typed in the brief: the agent's tool no longer fills it. */
  briefEdited: z.boolean(),
  /** The builder changed anything in the Draft: the agent's fill then touches only an unedited brief. */
  builderEdited: z.boolean(),
  include: z.array(z.enum(SecondOpinionInclude)),
  accountId: AccountId.nullable(),
  model: z.string().nullable(),
  effort: z.enum(Effort).nullable(),
  /** Queue a turn in the asking session with the result. */
  weigh: z.boolean(),
  verdict: z.string().max(300).nullable(),
  findings: z.array(SecondOpinionFinding),
  reply: z.string().max(20_000).nullable(),
  error: z.string().nullable(),
  /** What the snapshot left out and why ("2 secret files in the diff"). */
  omitted: z.array(z.string()),
  /** Findings stored on plan rows, by their index in `findings`. */
  landed: z.array(z.object({ index: z.int(), findingId: ShapeFindingId, rowKey: BriefKey })),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  /**
   * What the answer's reviewer session used, known once its turn has ended. `costUsd` is null when the
   * provider reports no dollar cost.
   */
  usage: z
    .object({ tokens: z.int().positive(), costUsd: z.number().positive().nullable() })
    .nullable()
    .default(null),
});
export type SecondOpinionBody = z.infer<typeof SecondOpinionBody>;

/** The chat tool's input: the agent drafts; it never sends. */
export const DraftSecondOpinionInput = z.object({
  lens: z.enum(SecondOpinionLens),
  question: z.string().max(2000).nullable(),
  brief: z.string().max(8000),
  include: z.array(z.enum(SecondOpinionInclude)),
});
export type DraftSecondOpinionInput = z.infer<typeof DraftSecondOpinionInput>;

/** The reviewer's only 10db tool. */
export const FinishSecondOpinionInput = z.object({
  verdict: z.string().min(1).max(300),
  findings: z.array(SecondOpinionFinding).max(20),
  reply: z.string().min(1).max(20_000),
});
export type FinishSecondOpinionInput = z.infer<typeof FinishSecondOpinionInput>;

export const SecondOpinionToolName = { Finish: 'finish_second_opinion' } as const;
export type SecondOpinionToolName =
  (typeof SecondOpinionToolName)[keyof typeof SecondOpinionToolName];

export const SecondOpinionToolInputs = {
  [SecondOpinionToolName.Finish]: FinishSecondOpinionInput,
} as const;

/** `PATCH /second-opinions/:id`: Draft only. */
export const SecondOpinionPatch = z.object({
  lens: z.enum(SecondOpinionLens).optional(),
  question: z.string().max(2000).nullable().optional(),
  brief: z.string().max(8000).optional(),
  include: z.array(z.enum(SecondOpinionInclude)).optional(),
  accountId: AccountId.nullable().optional(),
  model: z.string().nullable().optional(),
  effort: z.enum(Effort).nullable().optional(),
  weigh: z.boolean().optional(),
});
export type SecondOpinionPatch = z.infer<typeof SecondOpinionPatch>;

/** `POST /second-opinions/:id/again`: an optional follow-up question. */
export const SecondOpinionAgainInput = z.object({ question: z.string().max(2000).optional() });
export type SecondOpinionAgainInput = z.infer<typeof SecondOpinionAgainInput>;
