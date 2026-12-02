/**
 * Words a gate prints when it failed on git's state rather than on the code: a clean-tree or diff check, an
 * uncommitted or untracked file, a comparison with HEAD. A lane run's commits are not on HEAD until they
 * land, so only such a failure is worth the note that the gate saw the run's work as uncommitted.
 */
const GIT_STATE_WORDS =
  /\buncommitted\b|\buntracked\b|working tree|working directory|\bindex\b.{0,20}\bclean\b|nothing to commit|\bgit (?:diff|status)\b|\bHEAD\b|\bdirty\b/i;

/** Whether a failed gate's output suggests it read git's state. */
export function gateReadGitState(tail: string): boolean {
  return GIT_STATE_WORDS.test(tail);
}
