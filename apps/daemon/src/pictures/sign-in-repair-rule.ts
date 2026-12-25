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
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>'],
  [/\b(pid|process)[ =:#]*\d+/gi, '$1 <pid>'],
  // Four digits or more, so a bracketed status such as [401] or [500] still names its own fault.
  [/\[\d{4,}\]/g, '[<pid>]'],
  [/\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/gi, '<id>'],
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

/**
 * `devLoginProblem`'s words for a run that is no fault of the command: it ran out of time, needs Docker
 * allowed in Settings, or was stopped. A repair of the repository cannot fix any of them.
 */
const NOT_THE_COMMAND =
  /did not finish in \d+ seconds|Allow Docker in Settings|dev login was stopped/;

export function signInRepairVerdict(i: {
  readonly record: SignInRecord;
  readonly now: string;
  readonly appAnswers: boolean;
  /** Null: the project uses no Docker. */
  readonly dockerAnswers: boolean | null;
  readonly ledger: SignInRepairLedger | null;
  readonly ruleAsking: boolean;
  readonly setupTaskOpen: boolean;
}): SignInRepairVerdict {
  const { record, ledger } = i;
  if (i.setupTaskOpen) return SignInRepairVerdict.SetupOpen;
  // The command text the builder answered Not Now for.
  const notNowFor = ledger?.notNowFor ?? null;
  if (i.ruleAsking || (notNowFor !== null && notNowFor === record.command))
    return SignInRepairVerdict.BuilderAsks;
  if (NOT_THE_COMMAND.test(record.problem)) return SignInRepairVerdict.TimedOut;
  if (!i.appAnswers || i.dockerAnswers === false) return SignInRepairVerdict.StackDown;
  if (ledger?.fingerprints.includes(record.fingerprint) === true)
    return SignInRepairVerdict.AlreadyRepaired;
  if (ledger !== null && Date.parse(i.now) - Date.parse(ledger.lastStartAt) < REPAIR_COOL_DOWN_MS)
    return SignInRepairVerdict.CoolingDown;
  // Last, so a failure no repair could start for says so on its first showing, and NotYet means that a
  // repeat would start one.
  const sinceFirst = record.firstAt === null ? 0 : Date.parse(i.now) - Date.parse(record.firstAt);
  if (record.repeats < 2 || sinceFirst < REPAIR_MIN_GAP_MS) return SignInRepairVerdict.NotYet;
  return SignInRepairVerdict.Start;
}

/**
 * The card's line about the repair: what 10db does if the failure repeats, or why it starts none. Null when a
 * task is open or starts now, as the card then says so itself.
 */
export function signInRepairLine(i: {
  readonly verdict: SignInRepairVerdict;
  readonly ledger: SignInRepairLedger | null;
  readonly ruleAsking: boolean;
}): string | null {
  switch (i.verdict) {
    case SignInRepairVerdict.NotYet:
      return '10db starts the setup itself if it fails the same way again.';
    case SignInRepairVerdict.StackDown:
      return '10db starts no repair while the app or Docker is not answering.';
    case SignInRepairVerdict.TimedOut:
      return '10db starts no repair for this: the command did not fail on its own.';
    case SignInRepairVerdict.AlreadyRepaired:
      return '10db already tried to repair this same failure, so it starts no other.';
    case SignInRepairVerdict.CoolingDown: {
      // The daemon runs on the builder's Mac, so its zone is theirs. The end is under a day away, so the
      // time of day alone names it.
      const until = new Date(
        Date.parse(i.ledger?.lastStartAt ?? '') + REPAIR_COOL_DOWN_MS,
      ).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      return `10db started a repair less than a day ago, so it starts no other until ${until}.`;
    }
    case SignInRepairVerdict.BuilderAsks:
      return i.ruleAsking
        ? 'You asked to be asked, so 10db starts no repair itself.'
        : 'You answered Not Now for this command, so 10db starts no repair until it changes.';
    case SignInRepairVerdict.SetupOpen:
    case SignInRepairVerdict.Start:
      return null;
  }
}
