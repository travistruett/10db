// What Sessions calls the panel that turns a conversation into Board tasks. "Plan" alone reads as
// think-before-editing to anyone who knows Claude Code, which this is not, so every name says Tasks.

/** The panel's name: its heading, its landmark, the button that opens it and its full page's name. */
export const PLAN_PANEL_NAME = 'Plan Tasks';

/** The toggle's, its tooltip's and the ⋯ menu's words: "Show Plan Tasks" while the panel is closed. */
export const planToggleLabel = (open: boolean): string =>
  open ? `Close ${PLAN_PANEL_NAME}` : `Show ${PLAN_PANEL_NAME}`;

/** Shown over a session while files are dragged onto the window. */
export const DROP_AREA = {
  title: 'Drop to Attach',
  detail: 'Files and pictures go with your next message.',
} as const;

/** The composer's placeholder while Planning is on and the plan has no rows yet. */
export const PLANNING_PLACEHOLDER = 'What should this plan cover?';
