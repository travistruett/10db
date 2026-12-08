// What Sessions calls the panel that turns a conversation into Board tasks. "Plan" alone reads as
// think-before-editing to anyone who knows Claude Code, which this is not, so every name says Tasks.

/** The panel's name: its heading, its landmark, the button that opens it and its full page's name. */
export const PLAN_PANEL_NAME = 'Plan Tasks';

/** The toggle's, its tooltip's and the ⋯ menu's words: "Show Plan Tasks" while the panel is closed. */
export const planToggleLabel = (open: boolean): string =>
  open ? `Close ${PLAN_PANEL_NAME}` : `Show ${PLAN_PANEL_NAME}`;

/** Shown over the window while files are dragged onto a session. */
export const DROP_WORDS = 'Drop to bring it into this session';

/** The composer's placeholder while Planning is on and the plan has no rows yet. */
export const PLANNING_PLACEHOLDER = 'What should this plan cover?';
