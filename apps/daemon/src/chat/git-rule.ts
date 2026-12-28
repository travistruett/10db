import { JUDGED_OWN_TOOLS } from '../trust';

/**
 * The chat tools that reach GitHub: a push and a pull request send the builder's work out, a merge writes to a
 * shared branch. None is in `allowedTools`, and on every judge the hook asks, so each call stops in one place:
 * a push or a pull request the builder asked for goes on from there (`asked-push.ts`), and the rest is a card. The
 * session's own judge settles none of them: it is never shown what the builder wrote, and Claude's auto mode
 * approves all three unasked.
 */
export const JUDGED_CHAT_TOOLS: ReadonlySet<string> = JUDGED_OWN_TOOLS;

/** Why a call to one of them stops. */
export const JUDGED_CHAT_TOOL_ASK =
  'This tool sends work to GitHub or merges it, which happens when the builder asked for it or allows it.';

/**
 * What a chat's shell is refused with when it writes git or GitHub: the daemon does those through the chat's
 * tools, with hooks off, on pinned remotes, and judged where they send data out. Reads (`status`, `diff`, `log`,
 * `show`) run in the shell as they do for a lane.
 */
export const CHAT_GIT_REFUSAL =
  'A chat changes git and GitHub through its tools, not its shell: make_branch, switch_branch, pull, update_branch (merges the base into your own branch), cancel_update, commit_changes, push_branch, open_pull_request and merge_pull_request. Reading (git status, diff, log, show) runs here.';
