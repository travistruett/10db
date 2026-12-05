/**
 * The context readings, as a percent of the session's own window, at which a session is asked to hand
 * off and is then reminded. A reading is already a share of the window the provider reports (Claude's
 * and Codex's windows differ), so the lines are the same rule on both.
 */
export interface HandoffLines {
  readonly handoffAt: number;
  readonly nudgeAt: number;
}

/** The share of the window a session with a briefing should get to work in before it is asked to hand off. */
export const WORKING_ROOM_PCT = 33;

/** The least working room a briefed session gets, however little of the window the briefing left. */
export const MIN_WORKING_ROOM_PCT = 5;

/** The share of the window left after the briefing that working room may take: the rest is the hand-off's. */
const ROOM_SHARE_OF_REMAINDER = 0.6;

/**
 * The latest a line derived from the briefing may fall. Past it the window is too near full for the
 * agent to still write its hand-off, so the lines stop here; a project's own lines are never moved down.
 */
export const BRIEFED_HANDOFF_CEILING_PCT = 85;
export const BRIEFED_NUDGE_CEILING_PCT = 92;

/** A copy's setup session hands off only near the end of its window: it is a short errand, not a task's work. */
export const SETUP_LANE_LINES: HandoffLines = {
  handoffAt: BRIEFED_HANDOFF_CEILING_PCT,
  nudgeAt: BRIEFED_NUDGE_CEILING_PCT,
};

/**
 * Where a session hands off and is nudged. A session with no briefing uses the project's lines. One that
 * began from a briefing measures its working room from where the briefing left it: the hand-off line is
 * the baseline plus the working room (a third of the window, less where the briefing leaves little), and
 * the nudge keeps the project's distance from its hand-off line. Neither falls below the project's lines.
 */
export function handoffLines(
  project: { readonly handoffPct: number; readonly nudgePct: number },
  baselinePct: number | null,
): HandoffLines {
  if (baselinePct === null) return { handoffAt: project.handoffPct, nudgeAt: project.nudgePct };
  const room = Math.max(
    MIN_WORKING_ROOM_PCT,
    Math.min(WORKING_ROOM_PCT, (100 - baselinePct) * ROOM_SHARE_OF_REMAINDER),
  );
  const handoffAt = Math.max(
    project.handoffPct,
    Math.min(baselinePct + room, BRIEFED_HANDOFF_CEILING_PCT),
  );
  const nudgeAt = Math.min(
    handoffAt + (project.nudgePct - project.handoffPct),
    Math.max(project.nudgePct, BRIEFED_NUDGE_CEILING_PCT),
  );
  return { handoffAt, nudgeAt };
}
