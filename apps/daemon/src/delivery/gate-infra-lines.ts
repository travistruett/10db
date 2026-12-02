/** A failure in the machinery under a check, not in the code it checks. */
export interface InfraLine {
  readonly id: string;
  /** What a notice says in the line's place. */
  readonly label: string;
}

interface InfraPattern extends InfraLine {
  readonly pattern: RegExp;
}

/**
 * The lines a gate's output shows when its machinery died: a lost database connection, a type checker
 * that crashed, a killed process or an exhausted heap. Each reads as the tool prints it, not as a test
 * would assert on it, and an output that matches none is read as the code's own failure.
 */
export const INFRA_LINES: readonly InfraPattern[] = [
  {
    id: 'database-connection',
    label: 'the database connection dropped',
    pattern:
      /server conn crashed\?|server closed the connection unexpectedly|terminating connection due to administrator command|could not (?:connect|receive data from) server|connection (?:to server .{0,80})?(?:was )?(?:lost|reset by peer)\b|the database system is (?:shutting down|starting up)/i,
  },
  {
    id: 'type-checker-crash',
    label: 'the type checker crashed',
    pattern:
      /\bINTERNAL ERROR\b|\bFatal Python error\b|Traceback \(most recent call last\):[\s\S]{0,400}RecursionError/,
  },
  {
    id: 'process-killed',
    label: 'a process was killed',
    pattern:
      /(?:^|\s)(?:Killed|Terminated)(?::\s*\d+)?\s*$|\bSIGKILL\b|\bSIGSEGV\b|\bSegmentation fault\b|\bError 137\b|exit(?:ed)? (?:with )?(?:status|code) 137\b/m,
  },
  {
    id: 'out-of-memory',
    label: 'a process ran out of memory',
    pattern:
      /JavaScript heap out of memory|FATAL ERROR: .{0,80}Allocation failed|\bOut of memory\b|\bCannot allocate memory\b/i,
  },
];

/** What a check that ran past its limit counts as, for the notice and the two-run rule. */
export const TIMEOUT_LINE: InfraLine = { id: 'timeout', label: 'the check timed out' };

/** The first infrastructure line `tail` shows, or null when it shows none. */
export function infraLineOf(tail: string): InfraLine | null {
  const found = INFRA_LINES.find((line) => line.pattern.test(tail));
  return found === undefined ? null : { id: found.id, label: found.label };
}

/**
 * What two runs share when they hit the same infrastructure failure: the line's id, or for a timeout the
 * id and the command, since two different commands timing out say nothing of each other.
 */
export function infraSignature(line: InfraLine, command: string): string {
  return line.id === TIMEOUT_LINE.id ? `${line.id}:${command}` : line.id;
}
