import { cutWhole } from '@10db/contracts';
import { createHash } from 'node:crypto';
import { stripAnsi } from './ci-fix-text';

/**
 * What comes before each line's text in a job's log: the time, after the mark that can start the log,
 * and ahead of it the job and step columns `gh` adds.
 */
const PREFIX = /^(?:[^\t]*\t[^\t]*\t)?\W?\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
/** A count of nothing wrong, as a passing summary prints it. */
const NONE_WRONG = /\b0 (?:failed|failures?|errors?)\b/gi;
/** A line that says something is wrong. */
const WRONG = /error|fail|panic|assert|\[warn\]|^diff in |✗|✘|×|RUSTSEC-\d|GHSA-|CVE-\d/i;
/** A line that runs print whether they pass or not, though it may name an error or a failure. */
const BOILERPLATE =
  /^##\[warning\]|^(?:Compiling|Checking|Downloaded|Documenting|Fresh|Locking|Adding|Updating) \S+ v\d|^▶ .+ started$/;
/** Opens the runner's echo of a step: its script or action, inputs and environment. */
const ECHO_START = '##[group]Run ';
const ECHO_END = '##[endgroup]';
/** A line naming only a file, such as the heading over a linter's findings. */
const PATH_ONLY = /^[\w./@-]*\/[\w./@-]+\.\w{1,6}$/;
/** A line that says only that some command failed, which every failure prints. */
const GENERIC =
  /process completed with exit code|command failed with exit code|ELIFECYCLE|^make(\[\d+\])?: \*\*\*/i;
/** A passing test, whose name may speak of errors. */
const PASSED = /^(✓|✔)|\.\.\. ok$/;

/** `line` without what differs between two runs of the same failure. */
function steady(line: string): string {
  return line
    .replace(PREFIX, '')
    .replace(/\/(?:home|Users)\/runner\/work\/[^/\s]+\/[^/\s]+\//g, '')
    .replace(/\b[0-9a-f]{7,40}\b/gi, '#')
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s|m)\b/g, '<time>')
    .replace(/\b\d+(?= (?:passed|skipped)\b)|\b[1-9]\d*(?= failed\b)|(?<=\()\d+(?=\))/g, 'N')
    .trim();
}

/** The lines a job's steps printed, without the runner's echo of each step. */
function printed(log: string): string[] {
  const lines: string[] = [];
  let echo = false;
  for (const line of stripAnsi(log).split(/\r?\n/).map(steady)) {
    if (line.startsWith(ECHO_START)) echo = true;
    if (!echo) lines.push(line);
    else if (line === ECHO_END) echo = false;
  }
  return lines;
}

/** The lines of the logs that may say something of a failure, and of those the ones that say what is wrong. */
function read(logs: readonly string[]): { readonly lines: string[]; readonly wrong: string[] } {
  const lines = logs
    .flatMap(printed)
    .filter((line) => !GENERIC.test(line) && !PASSED.test(line) && !BOILERPLATE.test(line));
  return { lines, wrong: lines.filter((line) => WRONG.test(line.replace(NONE_WRONG, ''))) };
}

/** The longest line of a log a notice quotes. */
const REASON_CHARS = 200;

/** The first line of the logs that says what is wrong, to show a person; null when none does. */
export function ciFailureReason(logs: readonly string[]): string | null {
  const first = read(logs).wrong[0]?.replace(/^##\[error\]/, '');
  if (first === undefined) return null;
  return first.length > REASON_CHARS ? `${cutWhole(first, REASON_CHARS)}…` : first;
}

/**
 * A fingerprint of why a check failed, from the logs of its failing jobs: the lines that say what is
 * wrong, whatever their order, time or commit. Two pull requests with the same one fail for the same
 * cause. Null when no line says more than that a command failed, so nothing is taken to be shared.
 */
export function ciFailureCause(logs: readonly string[]): string | null {
  const { lines, wrong } = read(logs);
  if (wrong.length === 0) return null;
  const said = [...new Set([...wrong, ...lines.filter((line) => PATH_ONLY.test(line))])].sort();
  return createHash('sha256').update(said.join('\n')).digest('hex').slice(0, 16);
}
