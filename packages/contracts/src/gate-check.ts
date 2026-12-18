import { z } from 'zod';

/** How one phase of the gate ended. */
export const PhaseStatus = { Passed: 'passed', Failed: 'failed', Skipped: 'skipped' } as const;
export type PhaseStatus = (typeof PhaseStatus)[keyof typeof PhaseStatus];

export const CheckPhase = z.object({
  name: z.string().min(1).max(64),
  seconds: z.int().min(0),
  status: z.enum(PhaseStatus),
});
export type CheckPhase = z.infer<typeof CheckPhase>;

/**
 * What a check judged and how it ran: the work (`head`), the base line it stood on (`baseTip`), the
 * tree it checked (`tree`; null when the files on disk were checked, not a commit), how long it
 * took and waited, and its phases. `flaky` and `quarantined` are the test files the check passed on
 * rerun and the ones it set aside.
 */
export const GateCheckDetail = z.object({
  head: z.string().nullable(),
  baseTip: z.string().nullable(),
  tree: z.string().nullable(),
  durationMs: z.int().min(0),
  queuedMs: z.int().min(0).nullable(),
  timedOut: z.boolean(),
  phases: z.array(CheckPhase).nullable(),
  flaky: z.array(z.string()).default([]),
  quarantined: z.array(z.string()).default([]),
});
export type GateCheckDetail = z.infer<typeof GateCheckDetail>;

const PHASE_NAME = /^[\w-]{1,64}$/;
const PASS_LINE = /^GATE PASS (.*) \((\d+)s\)$/;
const FAIL_PREFIX = 'GATE FAIL: ';
const LOGS_SEPARATOR = ' — logs in ';
const TOTAL_TIME = / \(\d+s\)$/;
const TIMED = /^(\S+) (\d+)s$/;
const SKIPPED = /^(\S+) skipped(?: \(.*\))?$/;

/**
 * The failed names and the breakdown of `GATE FAIL: <names> — logs in <folder>; <breakdown> (<n>s)`, or
 * null when the line is not one or has no breakdown. Read by position: a project's own code can print
 * the line, and one pattern over both separators backtracks on a long malformed one.
 */
function failLine(line: string): { failed: string[]; breakdown: string } | null {
  const total = TOTAL_TIME.exec(line);
  if (!line.startsWith(FAIL_PREFIX) || total === null) return null;
  const body = line.slice(FAIL_PREFIX.length, total.index);
  const logs = body.indexOf(LOGS_SEPARATOR);
  if (logs === -1) return null;
  const rest = body.slice(logs + LOGS_SEPARATOR.length);
  const end = rest.indexOf(';');
  if (end === -1 || rest[end + 1] !== ' ') return null;
  const names = body.slice(0, logs).split(' ');
  return { failed: names.filter((n) => n !== ''), breakdown: rest.slice(end + 2) };
}

/**
 * The phases of the last summary line 10db's own gate prints (`scripts/gate.sh`), or null when there
 * is no such line or any phase on it is unreadable: a partial list would read as a gate that skipped
 * the rest.
 */
export function phasesOf(output: string): CheckPhase[] | null {
  const lines = output.split('\n').map((line) => line.trim());
  const line = lines.findLast((l) => l.startsWith('GATE PASS ') || l.startsWith(FAIL_PREFIX));
  if (line === undefined) return null;
  let breakdown: string | undefined;
  let failed: string[] = [];
  const pass = PASS_LINE.exec(line);
  if (pass) breakdown = pass[1];
  else {
    const fail = failLine(line);
    if (fail === null) return null;
    ({ failed, breakdown } = fail);
  }
  if (breakdown === undefined || breakdown.trim() === '') return null;
  const phases: CheckPhase[] = [];
  for (const entry of breakdown.split(' · ')) {
    const timed = TIMED.exec(entry);
    const skipped = SKIPPED.exec(entry);
    const name = timed?.[1] ?? skipped?.[1];
    if (name === undefined || !PHASE_NAME.test(name)) return null;
    if (timed) {
      phases.push({
        name,
        seconds: Number(timed[2]),
        status: failed.includes(name) ? PhaseStatus.Failed : PhaseStatus.Passed,
      });
    } else phases.push({ name, seconds: 0, status: PhaseStatus.Skipped });
  }
  return phases;
}
