import { z } from 'zod';
import { HandoffId, SessionId, WorkstreamId } from './ids';

const Lines = z.array(z.string().min(1));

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

/** Why a session was asked to hand off: its context filled, or its account neared its usage limit. */
export const HandoffCause = { Context: 'context', Account: 'account' } as const;
export type HandoffCause = (typeof HandoffCause)[keyof typeof HandoffCause];

/**
 * How a workstream's sessions are told to hand off. While there is one arm, every workstream runs the
 * project's percent pair, recorded so later arms can be compared against it.
 */
export const HandoffArm = { Percent: 'percent' } as const;
export type HandoffArm = (typeof HandoffArm)[keyof typeof HandoffArm];

/** The project's percent pair as an arm's name, for example `percent:30/40`. */
export function percentPairArm(handoffPct: number, nudgePct: number): string {
  return `${HandoffArm.Percent}:${String(handoffPct)}/${String(nudgePct)}`;
}
