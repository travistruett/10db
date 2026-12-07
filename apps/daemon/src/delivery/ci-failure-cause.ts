import { createHash } from 'node:crypto';
import { stripAnsi } from './ci-fix-text';

/** The time GitHub puts before each line of a job's log, after the mark that can start the file. */
const TIMESTAMP = /^\W?\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
/** A line that says something is wrong. */
const WRONG = /error|fail|panic|assert|\[warn\]|✗|✘|×|RUSTSEC-\d|GHSA-|CVE-\d/i;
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
    .replace(TIMESTAMP, '')
    .replace(/\/(?:home|Users)\/runner\/work\/[^/\s]+\/[^/\s]+\//g, '')
    .replace(/\b[0-9a-f]{7,40}\b/gi, '#')
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s|m)\b/g, '<time>')
    .replace(/\b\d+(?= (?:passed|failed|skipped)\b)|(?<=\()\d+(?=\))/g, 'N')
    .trim();
}

/**
 * A fingerprint of why a check failed, from the logs of its failing jobs: the lines that say what is
 * wrong, whatever their order, time or commit. Two pull requests with the same one fail for the same
 * cause. Null when no line says more than that a command failed, so nothing is taken to be shared.
 */
export function ciFailureCause(logs: readonly string[]): string | null {
  const lines = logs
    .flatMap((log) => stripAnsi(log).split(/\r?\n/))
    .map(steady)
    .filter((line) => !GENERIC.test(line) && !PASSED.test(line));
  const wrong = lines.filter((line) => WRONG.test(line));
  if (wrong.length === 0) return null;
  const said = [...new Set([...wrong, ...lines.filter((line) => PATH_ONLY.test(line))])].sort();
  return createHash('sha256').update(said.join('\n')).digest('hex').slice(0, 16);
}
