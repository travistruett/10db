/**
 * A fix to the daemon, or one that names no scope: what can keep lanes from working until it is
 * installed. A fix scoped to anything else is not.
 */
const URGENT_SUBJECT = /^fix(\(daemon\))?!?: /;

/** Whether any of these commit subjects is a fix that should not wait for the install window. */
export function carriesUrgentFix(subjects: readonly string[]): boolean {
  return subjects.some((subject) => URGENT_SUBJECT.test(subject));
}
