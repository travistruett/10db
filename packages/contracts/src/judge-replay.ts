import { z } from 'zod';
import { JudgeDecision } from './judge';

/**
 * The decisions a replay can score: those 10db records something about afterwards that says whether the answer
 * was right.
 */
export const ReplayDecision = {
  ShapeRecord: JudgeDecision.ShapeRecord,
  ShapeElsewhere: JudgeDecision.ShapeElsewhere,
  QuestionRoute: JudgeDecision.QuestionRoute,
  ThreadAnswer: JudgeDecision.ThreadAnswer,
} as const;
export type ReplayDecision = (typeof ReplayDecision)[keyof typeof ReplayDecision];

export function isReplayDecision(decision: JudgeDecision): decision is ReplayDecision {
  return Object.values<JudgeDecision>(ReplayDecision).includes(decision);
}

/** A logged call's question as it was asked, which a replay asks another model. */
export const ReplayQuestion = z.object({
  question: z.string(),
  options: z.array(z.string()).min(1),
  /** What each option means, by option. */
  criteria: z.record(z.string(), z.string()).optional(),
});
export type ReplayQuestion = z.infer<typeof ReplayQuestion>;

/** How many of a decision's newest scorable calls a replay may send. */
export const REPLAY_LIMITS = [25, 50, 100] as const;

const ReplayLimit = z.coerce.number().pipe(z.union(REPLAY_LIMITS.map((limit) => z.literal(limit))));

/** `GET /judge/replay`: what a replay of one decision would send. */
export const JudgeReplayPreviewQuery = z.object({
  decision: z.enum(ReplayDecision),
  limit: ReplayLimit.default(50),
});
export type JudgeReplayPreviewQuery = z.infer<typeof JudgeReplayPreviewQuery>;

export const JudgeReplayPreviewDto = z.object({
  decision: z.enum(ReplayDecision),
  /** The decision's logged calls that still hold what they sent. */
  logged: z.int().min(0),
  /** How many days a logged call keeps what it sent: as far back as a replay reaches. */
  keptDays: z.int().min(1),
  /** Those whose outcome is known: the only ones that can be scored. */
  known: z.int().min(0),
  /** The newest of the known ones, up to the limit asked for: what each model is sent. */
  calls: z.int().min(0),
  /** The Decisions account, which a replay runs on and bills; null when it can't run one. */
  account: z.string().nullable(),
  /** Why the Decisions account can't run a replay; null when it can. */
  unavailable: z.string().nullable(),
  /** Every model a replay can ask, with the most one model could cost for these calls. */
  models: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      maker: z.string(),
      maxUsd: z.number().min(0),
    }),
  ),
});
export type JudgeReplayPreviewDto = z.infer<typeof JudgeReplayPreviewDto>;

/** `POST /judge/replay`: run it. */
export const JudgeReplayRequest = z
  .object({
    decision: z.enum(ReplayDecision),
    limit: ReplayLimit,
    /** The makers the builder ticked: every model of theirs that can be called is asked. */
    makers: z.array(z.string().min(1)).min(1),
    /** The estimate the builder was shown: the run never spends past it. Zero when every model asked is free. */
    maxUsd: z.number().min(0),
  })
  .strict();
export type JudgeReplayRequest = z.infer<typeof JudgeReplayRequest>;

/** How one model did on one decision in its latest replay. */
export const JudgeReplayResultDto = z.object({
  decision: z.enum(ReplayDecision),
  model: z.string(),
  name: z.string(),
  ranAt: z.iso.datetime(),
  sent: z.int().min(0),
  answered: z.int().min(0),
  /** Answers that could be held against a known outcome. */
  scored: z.int().min(0),
  agreed: z.int().min(0),
  /** Mean over the answered calls; null when none answered or none reported a cost. */
  costPerMillionUsd: z.number().min(0).nullable(),
  /** Mean over the answered calls; null when none answered. */
  secondsPerDecision: z.number().min(0).nullable(),
});
export type JudgeReplayResultDto = z.infer<typeof JudgeReplayResultDto>;

/** `GET /judge/replays`: every decision's results, and the run in progress. */
export const JudgeReplaysDto = z.object({
  results: z.array(JudgeReplayResultDto),
  running: z
    .object({
      decision: z.enum(ReplayDecision),
      modelsDone: z.int().min(0),
      models: z.int().min(0),
    })
    .nullable(),
});
export type JudgeReplaysDto = z.infer<typeof JudgeReplaysDto>;
