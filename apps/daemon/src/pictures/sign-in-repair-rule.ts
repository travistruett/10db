import { createHash } from 'node:crypto';
import type { SignInRecord } from './sign-in-record';
import type { SignInRepairLedger } from './sign-in-repair-ledger';

// When a failed picture sign-in is repaired by a task 10db starts on its own. The failure is counted once per
// check (`sign-in-record.ts`); this file says which failures are the same and when a repeat starts a repair.

/** Parts of a failure that differ between two runs of the same fault, in the order they are replaced. */
const VARYING: readonly (readonly [RegExp, string])[] = [
  [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<time>'],
  [/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?/g, '<time>'],
  [/\b\d+(?:\.\d+)?\s?(?:ms|seconds?|secs?|minutes?|mins?|s)\b/g, '<duration>'],
  [/(?:\/private)?\/(?:var\/folders|tmp)\/\S*/g, '<tmp>'],
  [/\b(localhost|(?:\d{1,3}\.){3}\d{1,3}):\d{2,5}\b/g, '$1:<port>'],
  [/\bports?\s+\d{2,5}\b/gi, 'port <port>'],
  [/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, '<id>'],
];

function steady(text: string): string {
  return VARYING.reduce((out, [pattern, to]) => out.replace(pattern, to), text);
}

/** The same failure twice gives the same fingerprint; another exit code or another first error gives another. */
export function signInFingerprint(f: {
  readonly problem: string;
  readonly exitCode: number | null;
  readonly tail: string;
}): string {
  return createHash('sha256')
    .update(JSON.stringify([steady(f.problem), f.exitCode, steady(f.tail)]))
    .digest('hex');
}

export const SignInRepairVerdict = {
  Start: 'start',
  NotYet: 'not_yet',
  StackDown: 'stack_down',
  TimedOut: 'timed_out',
  AlreadyRepaired: 'already_repaired',
  CoolingDown: 'cooling_down',
  BuilderAsks: 'builder_asks',
  SetupOpen: 'setup_open',
} as const;
export type SignInRepairVerdict = (typeof SignInRepairVerdict)[keyof typeof SignInRepairVerdict];

/** A repeat has to be this long after the failure first showed, so one flaky minute is not a pattern. */
export const REPAIR_MIN_GAP_MS = 10 * 60_000;

/** At most one repair per project in this long. */
export const REPAIR_COOL_DOWN_MS = 24 * 60 * 60_000;

/** `devLoginProblem`'s words for a command that ran out of time. */
const TIMED_OUT = /did not finish in \d+ seconds/;

export function signInRepairVerdict(i: {
  readonly record: SignInRecord;
  readonly now: string;
  readonly appAnswers: boolean;
  /** Null: the project uses no Docker. */
  readonly dockerAnswers: boolean | null;
  readonly ledger: SignInRepairLedger | null;
  readonly ruleAsking: boolean;
  /** The command text the builder answered Not Now for. */
  readonly notNowFor: string | null;
  readonly setupTaskOpen: boolean;
}): SignInRepairVerdict {
  const { record, ledger } = i;
  if (i.setupTaskOpen) return SignInRepairVerdict.SetupOpen;
  if (i.ruleAsking || (i.notNowFor !== null && i.notNowFor === record.command))
    return SignInRepairVerdict.BuilderAsks;
  const sinceFirst = record.firstAt === null ? 0 : Date.parse(i.now) - Date.parse(record.firstAt);
  if (record.repeats < 2 || sinceFirst < REPAIR_MIN_GAP_MS) return SignInRepairVerdict.NotYet;
  if (TIMED_OUT.test(record.problem)) return SignInRepairVerdict.TimedOut;
  if (!i.appAnswers || i.dockerAnswers === false) return SignInRepairVerdict.StackDown;
  if (ledger?.fingerprints.includes(record.fingerprint) === true)
    return SignInRepairVerdict.AlreadyRepaired;
  if (ledger !== null && Date.parse(i.now) - Date.parse(ledger.lastStartAt) < REPAIR_COOL_DOWN_MS)
    return SignInRepairVerdict.CoolingDown;
  return SignInRepairVerdict.Start;
}
