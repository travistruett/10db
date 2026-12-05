import { z } from 'zod';
import { HandoffId, SessionId, WorkstreamId } from './ids';

const Lines = z.array(z.string().min(1));

/** The files the writer would have the next session read before it starts, each with why. */
export const HandoffOrientation = z.object({
  files: z
    .array(z.object({ path: z.string().min(1).max(500), why: z.string().min(1).max(200) }))
    .max(12),
});
export type HandoffOrientation = z.infer<typeof HandoffOrientation>;

/** The six-part handoff the agent writes (spec §5.3). 10db adds the git-derived facts itself. */
export const HandoffInput = z.object({
  objective: z.object({ task: z.string().min(1), acceptanceCriteria: Lines, nonGoals: Lines }),
  progress: z.object({ done: Lines, notDone: Lines, nextAction: z.string().min(1) }),
  codeState: z.object({ uncommittedSummary: z.string() }),
  reasoning: z.object({ decisions: Lines, tradeOffs: Lines, rejected: Lines }),
  validation: z.object({
    checks: z.array(z.object({ command: z.string().min(1), result: z.string().min(1) })),
    environmentProblems: Lines,
  }),
  continuity: z.object({
    blockers: Lines,
    pendingQuestions: Lines,
    backgroundJobs: Lines,
    notes: z.string(),
  }),
  orientation: HandoffOrientation.exactOptional(),
});
export type HandoffInput = z.infer<typeof HandoffInput>;

export const HandoffDto = z.object({
  id: HandoffId,
  workstreamId: WorkstreamId,
  sessionId: SessionId,
  content: HandoffInput,
  gitHead: z.string(),
  gitChangedFiles: z.array(z.string()),
  gitCommits: z.array(z.string()),
  createdAt: z.iso.datetime(),
});
export type HandoffDto = z.infer<typeof HandoffDto>;

/**
 * Why a handoff was written. `context` is the percent line (or a session keeping its context), `band` the
 * token band, `account` an account near its usage limit, `park` a claim or prerequisite the session
 * must wait behind, `conflict` a base merge it must hand to the merge step, `compaction` a session whose context was compacted under it, and `unasked` a
 * session that handed off with nothing asking it to: its own choice.
 */
export const HandoffCause = {
  Context: 'context',
  Band: 'band',
  Account: 'account',
  Park: 'park',
  Conflict: 'conflict',
  Compaction: 'compaction',
  Unasked: 'unasked',
} as const;
export type HandoffCause = (typeof HandoffCause)[keyof typeof HandoffCause];

/**
 * How a workstream's sessions are told to hand off: by the project's percent pair, or at a checkpoint
 * inside a band of tokens, which `control`, `a` and `c` set differently so they can be compared.
 */
export const HandoffArm = { Percent: 'percent', Control: 'control', A: 'a', C: 'c' } as const;
export type HandoffArm = (typeof HandoffArm)[keyof typeof HandoffArm];

export type BandArmName = typeof HandoffArm.Control | typeof HandoffArm.A | typeof HandoffArm.C;

/**
 * A band in tokens: past `soft` the session hands off at its next checkpoint, at `firm` it is asked
 * to hand off now, and by `stop` it hands off whatever it answered.
 */
export interface BandArm {
  readonly soft: number;
  readonly firm: number;
  readonly stop: number;
}

export const BAND_ARMS: Readonly<Record<BandArmName, BandArm>> = {
  [HandoffArm.Control]: { soft: 300_000, firm: 380_000, stop: 400_000 },
  [HandoffArm.A]: { soft: 200_000, firm: 300_000, stop: 400_000 },
  [HandoffArm.C]: { soft: 400_000, firm: 450_000, stop: 500_000 },
};

/** A window smaller than this holds no band of those lines, so its lane keeps the percent arm. */
export const BAND_MIN_WINDOW_TOKENS = 800_000;

/** A briefed session's lines sit at least this far past its first reading. */
export const BAND_BRIEFING_MARGIN_TOKENS = 50_000;

/** The percent pair a project stores while it has tuned nothing; only such a project runs a band. */
export const LEARNING_PAIR = { handoffPct: 30, nudgePct: 40 } as const;

export function learnsBand(project: {
  readonly handoffPct: number;
  readonly nudgePct: number;
}): boolean {
  return (
    project.handoffPct === LEARNING_PAIR.handoffPct && project.nudgePct === LEARNING_PAIR.nudgePct
  );
}

/** What can end a unit of work cleanly: a commit, or a plan-first build step recording its plan. */
export const CheckpointKind = { Commit: 'commit', Plan: 'plan' } as const;
export type CheckpointKind = (typeof CheckpointKind)[keyof typeof CheckpointKind];

/** The answer to a session that asks to keep its context. */
export interface KeepAnswer {
  readonly kept: boolean;
  readonly message: string;
}

/** The project's percent pair as an arm's name, for example `percent:30/40`. */
export function percentPairArm(handoffPct: number, nudgePct: number): string {
  return `${HandoffArm.Percent}:${String(handoffPct)}/${String(nudgePct)}`;
}
