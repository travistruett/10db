import {
  failingTests,
  failureKey,
  failureReasons,
  readGateFailures,
  readStepLog,
  withoutColour,
} from './gate-failures';
import { infraLineOf } from './gate-infra-lines';

/**
 * What a pytest log says each failing test died of: the `E` lines of each block under FAILURES and
 * ERRORS, where the whole exception is printed. A log with no such block (`--tb=no`, `--tb=line`) has
 * only its short summary's `FAILED <file>::<test> - <reason>` lines.
 */
function pytestReports(lines: readonly string[]): string[][] {
  const blocks: string[][] = [];
  let inFailures = false;
  for (const line of lines) {
    if (/^=+ .* =+\s*$/.test(line)) inFailures = /^=+ (?:FAILURES|ERRORS) =+\s*$/.test(line);
    else if (!inFailures) continue;
    // A long test name leaves one underscore a side; `_ _ _` divides the frames within one block.
    else if (/^_+ (?!_ ).+ _+\s*$/.test(line)) blocks.push([]);
    else if (/^E\s/.test(line)) blocks.at(-1)?.push(line);
  }
  if (blocks.length > 0) return blocks;
  return lines.filter((line) => /^(?:FAILED|ERROR) [^\s:]+\.py\b/.test(line)).map((line) => [line]);
}

/** What a step's log says of each failing test it names, as pytest or vitest prints it. */
function failureReports(log: string): string[][] {
  const text = withoutColour(log);
  const reasons = failureReasons(text);
  return [
    ...pytestReports(text.split(/\r?\n/)),
    ...failingTests(text).map((test) => [reasons.get(failureKey(test)) ?? '']),
  ];
}

/**
 * The gate's output, ending with the infrastructure line its failing steps' logs show, when the output
 * shows none itself: a gate that sends each step to a log prints only the log's name. Every failing
 * step must name a failing test and every one of those tests must have died of such a line, so a real
 * failure beside a dropped connection, or a passing test that logs one, leaves the output as it was.
 */
export async function withLoggedCrash(checkout: string, tail: string): Promise<string> {
  if (infraLineOf(tail) !== null) return tail;
  const steps = await readGateFailures(checkout, tail);
  let first: string | undefined;
  for (const step of steps) {
    const reports = failureReports((await readStepLog(step)) ?? '');
    if (reports.length === 0) return tail;
    for (const report of reports) {
      const line = report.find((l) => infraLineOf(l) !== null);
      if (line === undefined) return tail;
      first ??= line;
    }
  }
  if (first === undefined) return tail;
  return `${tail.trimEnd()}\nEvery failing test in the step logs failed like this: ${first.trim()}\n`;
}
