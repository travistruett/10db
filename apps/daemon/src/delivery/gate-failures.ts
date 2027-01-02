import { isAbsolute, join, normalize, sep } from 'node:path';
import { failedSteps } from '../briefing';
import { readRepoBytesIn } from '../sessions';
import { stripAnsi } from './ci-fix-text';

/** A test a gate step's log says failed; `name` is null when the whole file failed to run. */
export interface FailingTest {
  readonly file: string;
  readonly name: string | null;
}

/** A gate step that failed: its rerun command when the gate named one, its log in the checkout, its failing tests. */
export interface GateStepFailure {
  readonly name: string;
  readonly command: string | null;
  /** Absolute, for showing to the builder only; null when the gate named a log outside the checkout. */
  readonly logPath: string | null;
  /** Where `readStepLog` opens the log: its path under the checkout. Null when `logPath` is. */
  readonly log: StepLog | null;
  readonly tests: readonly FailingTest[];
}

/** A step's log by the checkout that holds it and its path below that checkout. */
export interface StepLog {
  readonly checkout: string;
  readonly relative: string;
}

/**
 * The most of a step's log 10db reads. A lane's gate writes the log, so a larger one is left unread
 * rather than held in the daemon's memory.
 */
const STEP_LOG_MAX_BYTES = 64 * 1024 * 1024;

/**
 * A failed step's log as text, or null when it has none 10db can read. The gate that wrote the log
 * ran a lane's code, and the log sits in a folder the lane can write, so it is opened under the
 * checkout by `openInRoot`: a log or log folder that is a link is refused at the open, and a FIFO or
 * an oversized file is refused unread.
 */
export async function readStepLog(step: GateStepFailure): Promise<string | null> {
  if (step.log === null) return null;
  const read = await readRepoBytesIn(
    step.log.checkout,
    step.log.relative,
    STEP_LOG_MAX_BYTES,
  ).catch(() => null);
  return read?.bytes.toString('utf8') ?? null;
}

/** `text` without terminal escape sequences: colours, cursor codes and hyperlinks. */
export function withoutColour(text: string): string {
  return stripAnsi(text);
}

/** The most lines the card quotes when no step or test could be read. */
const TAIL_LINES = 10;

/** Docker's container, network and volume lifecycle lines, and progress bars: output that says nothing of why. */
const LIFECYCLE =
  /^\s*(?:Container|Network|Volume)\s+\S+\s+(?:Creating|Created|Starting|Started|Running|Waiting|Healthy|Stopping|Stopped|Removing|Removed)\b|\d+%\||\[[=#>\-\s]{6,}\]/;
const WORRYING = /FAILED|Error|error:/;
/** A test that passed, whose own name can hold any of those words. */
const PASSED = /^\s*[✓✔]/;
const worries = (line: string): boolean => WORRYING.test(line) && !PASSED.test(line);

/** A gate's output with colour codes, trailing spaces, blank lines and container lifecycle lines dropped. */
function readableLines(tail: string): string[] {
  return withoutColour(tail)
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '' && !LIFECYCLE.test(line));
}

/**
 * The lines of a gate's output worth quoting when nothing in it parsed: colour codes, blank lines and
 * container lifecycle lines dropped, then the last ten, preferring those that name a failure or an error.
 */
export function gateTailLines(tail: string): string {
  const lines = readableLines(tail);
  const worrying = lines.filter(worries);
  return (worrying.length > 0 ? worrying : lines).slice(-TAIL_LINES).join('\n');
}

/**
 * The first line of a gate's output that names a failure or an error, read as `gateTailLines` reads it
 * and trimmed; null when none does.
 */
export function firstWorryingLine(tail: string): string | null {
  return readableLines(tail).find(worries)?.trim() ?? null;
}

const TEST_FILE = /^\S+\.(?:test|spec)\.[cm]?[jt]sx?$/;

/**
 * The failing tests a vitest log names, in order and once each: its ` FAIL  <project>  <file> > <suite> > <test>`
 * lines, and ` FAIL  <file> [ <file> ]` for a file that failed to run.
 */
export function failingTests(log: string): FailingTest[] {
  const found = new Map<string, FailingTest>();
  for (const line of withoutColour(log).split('\n')) {
    const match = /^\s*FAIL\s+(.+)$/.exec(line);
    if (!match?.[1]) continue;
    const words = match[1].split(/\s+/);
    const at = words.findIndex((w) => TEST_FILE.test(w));
    const file = words[at];
    if (at < 0 || file === undefined) continue;
    const rest = words.slice(at + 1).join(' ');
    const name = rest.startsWith('> ') ? rest.slice(2).trim() : null;
    const key = `${file}\0${name ?? ''}`;
    if (!found.has(key)) found.set(key, { file, name });
  }
  return [...found.values()];
}

/** The key a failing test has in `failureReasons`. */
export function failureKey(test: FailingTest): string {
  return `${test.file}\0${test.name ?? ''}`;
}

const REASON_MAX = 300;

/**
 * What a vitest log says of each failing test, keyed by `failureKey`: the first line after its first
 * ` FAIL ` line that is not blank and not another ` FAIL ` line (`Error: Test timed out in 30000ms.`,
 * `AssertionError: expected 1 to be 2`). A test with no such line has no entry.
 */
export function failureReasons(log: string): Map<string, string> {
  const lines = withoutColour(log).split('\n');
  const reasons = new Map<string, string>();
  lines.forEach((line, at) => {
    const [test] = failingTests(line);
    if (!test || reasons.has(failureKey(test))) return;
    // Tests with the same error print their FAIL lines one after another, above the one error.
    const reason = lines
      .slice(at + 1)
      .find((next) => next.trim() !== '' && !/^\s*FAIL\s/.test(next));
    if (reason === undefined) return;
    reasons.set(failureKey(test), reason.trim().slice(0, REASON_MAX));
  });
  return reasons;
}

/** The steps the gate's summary line names (`GATE FAIL: lint test — logs in .gate/; …`), each log at `<dir>/<step>.log`. */
function summarySteps(output: string): { name: string; log: string }[] {
  const match = /^GATE FAIL: (.+?) — logs in (\S+?)\/?(?:;|\s|$)/m.exec(output);
  if (!match?.[1] || !match[2]) return [];
  const dir = match[2];
  return match[1]
    .split(/\s+/)
    .filter((name) => /^[\w-]+$/.test(name))
    .map((name) => ({ name, log: `${dir}/${name}.log` }));
}

/** `log` as a path below `checkout`, or null when it is absolute or leaves the checkout. */
function inCheckout(checkout: string, log: string): StepLog | null {
  if (isAbsolute(log)) return null;
  const relative = normalize(log);
  if (relative === '..' || relative.startsWith(`..${sep}`)) return null;
  return { checkout, relative };
}

/**
 * The failing steps a gate's output names, from its `FAILED <step>: <command> (log <path>)` lines or else
 * its summary line, each with the failing tests its log in `checkout` names. None for a gate that prints
 * neither; a log that can't be read names no tests.
 */
export async function readGateFailures(
  checkout: string,
  output: string,
): Promise<GateStepFailure[]> {
  const text = withoutColour(output);
  const named = failedSteps(text);
  const steps =
    named.length > 0
      ? named.map((s) => ({ name: s.name, command: s.command, log: s.log }))
      : summarySteps(text).map((s) => ({ ...s, command: null }));
  return Promise.all(
    steps.map(async (step) => {
      const log = inCheckout(checkout, step.log);
      const failure = {
        name: step.name,
        command: step.command,
        logPath: log === null ? null : join(log.checkout, log.relative),
        log,
      };
      return {
        ...failure,
        tests: failingTests((await readStepLog({ ...failure, tests: [] })) ?? ''),
      };
    }),
  );
}

/**
 * Whether `file`, as a test runner printed it (relative to the repository or to its own package), is
 * one of the `changed` repo-relative paths.
 */
export function touchedBy(file: string, changed: readonly string[]): boolean {
  return changed.some((path) => path === file || path.endsWith(`/${file}`));
}
