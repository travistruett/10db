import { clipText, WorkstreamFailure } from '@10db/contracts';
import { CARD_SENTENCE_LIMIT } from './card-words';

/**
 * What a failed run's card says in plain words, built by 10db from what it recorded. The quoted parts are a
 * gate's or an agent's own text: they are only ever shown as text and sent back as a note.
 */
export interface FailureWords {
  /** The card's first line: what failed, naming the check, finding or file. */
  readonly happened: string;
  /** What Try Again tells the lane, which the builder can read on the card and add to. */
  readonly retryNote: string;
}

/** A gate step that failed, with the tests and the log 10db could read for it. */
export interface FailedCheck {
  readonly name: string;
  readonly command: string | null;
  readonly tests: readonly { readonly file: string; readonly name: string | null }[];
  readonly log: string | null;
}

const HAPPENED_MAX = 200;
/** Leaves the builder room to add to the note under the answer's own limit. */
const NOTE_MAX = 3500;
const NOTE_OPENS = "10db's note on what stopped the last run.";

function words(happened: string, note: readonly string[]): FailureWords {
  return {
    happened: clipText(happened, HAPPENED_MAX),
    retryNote: clipText([NOTE_OPENS, ...note].join('\n'), NOTE_MAX),
  };
}

/** "test", "test and migrations", "test, lint and build": names read as a list. */
function nameList(names: readonly string[]): string {
  const last = names.at(-1);
  if (last === undefined) return '';
  const rest = names.slice(0, -1);
  return rest.length === 0 ? last : `${rest.join(', ')} and ${last}`;
}

function andMore(items: readonly string[]): string {
  const [first = '', ...rest] = items;
  return rest.length === 0 ? first : `${first} and ${String(rest.length)} more`;
}

const FORMAT_OR_LINT = /(?:^|[-_:])(?:format|fmt|lint|prettier|eslint)(?:$|[-_:])/i;
const WORD_BUDGET = /word budget/i;

/**
 * Whether one more session can be expected to fix the gate with nobody's judgement: every failing check is a
 * formatter, a linter, or a test of nothing but a notes file's word budget.
 */
export function isMechanicalGateFailure(checks: readonly FailedCheck[]): boolean {
  return (
    checks.length > 0 &&
    checks.every(
      (check) =>
        FORMAT_OR_LINT.test(check.name) ||
        (check.tests.length > 0 && check.tests.every((test) => WORD_BUDGET.test(test.name ?? ''))),
    )
  );
}

/** A word budget's failure names each file that is over as `<path>: <n> words`. */
const OVER_BUDGET = /([\w./-]+\.md): (\d+) words/;

const TIMED_OUT = 'The checks ran past their time limit and were stopped';

export function gateWords(input: {
  readonly exitCode: number | null;
  readonly checks: readonly FailedCheck[];
  /** The first line of the output that names an error, when one does. */
  readonly line: string | null;
  /** The lines of the output worth quoting. */
  readonly quote: string;
  /** The gate ran out of time and no check of it had failed. */
  readonly timedOutOnly?: boolean;
}): FailureWords {
  if (input.timedOutOnly === true)
    return words(TIMED_OUT, [
      `${TIMED_OUT}. That alone does not show what was slow.`,
      'What it printed:',
      input.quote,
    ]);
  const [first] = input.checks;
  const over = input.checks.some((c) => c.tests.some((t) => WORD_BUDGET.test(t.name ?? '')))
    ? input.checks.map((c) => OVER_BUDGET.exec(c.log ?? '')).find((match) => match !== null)
    : undefined;
  const tests = input.checks.flatMap((c) => c.tests);
  const test = tests.map((t) => (t.name === null ? t.file : `${t.file} > ${t.name}`));
  const exit = input.exitCode === null ? '' : ` (exit ${String(input.exitCode)})`;
  const happened =
    over !== undefined
      ? `${over[1] ?? ''} is over its word budget, at ${over[2] ?? ''} words`
      : first === undefined
        ? `The checks failed${exit}.`
        : test.length > 0
          ? `${String(test.length)} test${test.length === 1 ? '' : 's'} failed in the ${nameList(input.checks.filter((c) => c.tests.length > 0).map((c) => c.name))} check${input.checks.filter((c) => c.tests.length > 0).length === 1 ? '' : 's'}.`
          : `The ${nameList(input.checks.map((c) => c.name))} check${input.checks.length === 1 ? '' : 's'} failed.`;
  return words(happened, [
    `The checks failed${exit}. Fix this before anything else.`,
    ...input.checks.map(
      (c) => `Failing check: ${c.name}${c.command === null ? '' : ` (\`${c.command}\`)`}`,
    ),
    ...(test.length === 0 ? [] : ['Failing tests:', ...test.slice(0, 10)]),
    'What it printed:',
    input.quote,
  ]);
}

export function reviewWords(input: {
  readonly role: string;
  readonly findings: readonly { readonly location?: string | null; readonly text: string }[];
}): FailureWords {
  const count = input.findings.length;
  const lines = input.findings.map((f) => {
    const text = f.text.replace(/\s+/g, ' ').trim();
    return f.location ? `${f.location}: ${text}` : text;
  });
  return words(
    count === 0
      ? `The ${input.role} step rejected the work`
      : // A count only: a finding's own words and paths are in the card's details, where they are read whole.
        `The ${input.role} step found ${String(count)} ${count === 1 ? 'problem' : 'problems'} that must be fixed first`,
    ['These findings still block:', ...lines.map((line, i) => `${String(i + 1)}. ${line}`)],
  );
}

export function handoffWords(input: {
  readonly role: string;
  /** What the last handoff said stood in its way, when it said. */
  readonly blocker: string | null;
}): FailureWords {
  const blocker = input.blocker?.replace(/\s+/g, ' ').trim() ?? '';
  return words(
    `The ${input.role} step kept handing off with nothing changed${blocker === '' ? '' : `: ${blocker}`}`,
    blocker === ''
      ? [
          'The last sessions handed off with nothing changed. Commit what is done before handing off again.',
        ]
      : [
          `The last session said this stood in its way: ${blocker}`,
          'Sort that out or work round it first, and commit what is done before handing off again.',
        ],
  );
}

const wordsOf = (text: string): string[] => text.toLowerCase().split(/\s+/).filter(Boolean);

/** A run of this many of the note's words, found in a line, marks the line as the note's. */
const QUOTED_RUN = 4;

/**
 * Splits a sent try-again note into the builder's own words and what is left of the note it started with.
 * Only `own` may be recorded as the builder's: the starting note quotes a gate's or an agent's text, and
 * every judge reads a builder's note as their instruction. It errs towards `context`, which still reaches
 * the lane: a line is 10db's when all of its words, or any `QUOTED_RUN` of them, stand in the starting note.
 */
export function splitRetryNote(
  sent: string,
  starting: string,
): { readonly own: string; readonly context: string } {
  const text = sent.replace(/\r\n?/g, '\n').trim();
  const note = starting.replace(/\r\n?/g, '\n').trim();
  // Kept whole, whatever was added around it: the rest is theirs, to the letter.
  if (text.includes(note)) return { own: text.split(note).join('\n').trim(), context: note };
  const quoted = ` ${wordsOf(note).join(' ')} `;
  const stands = (run: readonly string[]): boolean => quoted.includes(` ${run.join(' ')} `);
  const own: string[] = [];
  const context: string[] = [];
  for (const line of text.split('\n')) {
    const said = wordsOf(line);
    const theirs =
      said.length > 0 &&
      (stands(said) ||
        said.some(
          (_, i) => i + QUOTED_RUN <= said.length && stands(said.slice(i, i + QUOTED_RUN)),
        ));
    (theirs ? context : own).push(line);
  }
  return { own: own.join('\n').trim(), context: context.join('\n').trim() };
}

/** Why the base could not be brought into the branch: the files git named, and in what way they are stuck. */
export function baseWords(input: {
  readonly base: string;
  readonly paths: readonly string[];
  readonly reason: 'conflict' | 'uncommitted' | 'untracked' | 'markers';
}): FailureWords {
  const files = input.paths.length === 0 ? 'the branch' : andMore(input.paths);
  const happened = {
    conflict: `${input.base} conflicts with this work in ${files}`,
    uncommitted: `Uncommitted changes in ${files} stop ${input.base} from being merged`,
    untracked: `Untracked files stop ${input.base} from being merged: ${files}`,
    markers: `The conflicts from merging ${input.base} are still unresolved in ${files}`,
  }[input.reason];
  return words(happened, [`${happened}.`, ...input.paths.slice(0, 20)]);
}

/** Files a run's sessions kept leaving uncommitted. */
export function uncommittedWords(paths: readonly string[]): FailureWords {
  return words(`It kept leaving ${andMore(paths)} uncommitted`, [
    'The last sessions ended with these files uncommitted. Commit the ones the task needs and put the rest back.',
    ...paths.slice(0, 20),
  ]);
}

/**
 * Why a failed run is the builder's to move, and what has to change for it to go on. It claims a count or
 * a used-up limit only where the kind of failure and the recorded numbers say so.
 */
export function failedYours(input: {
  readonly kind: WorkstreamFailure;
  readonly role: string;
  /** The automatic fix attempts a run gets. */
  readonly fixLimit: number;
  /** A gate that ran out of time with no check of it failing. */
  readonly timedOutOnly: boolean;
  /** The rejections the reviewing step has recorded in this run, the last one included. */
  readonly rejections: number;
  /** The rejection that ended the run was sent back for no fix, because the task allows none. */
  readonly noFixRound: boolean;
}): string {
  const step = `The ${input.role} step`;
  const noFix = `10db has no automatic fix attempt left for this task (limit ${String(input.fixLimit)}).`;
  const times =
    input.rejections === 1
      ? 'once'
      : input.rejections === 2
        ? 'twice'
        : `${String(input.rejections)} times`;
  const noFixRound = input.noFixRound ? ', and this task allows no fix round' : '';
  const rejected = `${step} found blockers ${times}${noFixRound}.`;
  switch (input.kind) {
    // No count, which the card's body gives, and no verdict on the finding: a review can be wrong.
    case WorkstreamFailure.RejectedAtLimit:
      return `${step} did not accept the work${noFixRound}. Check what the reviewer reported, then retry with a correction, or with evidence that it is wrong.`;
    case WorkstreamFailure.NothingBuilt:
      return `${rejected} No code changed. Resolve the blocker before retrying.`;
    case WorkstreamFailure.GateFailed:
      return input.timedOutOnly
        ? `${noFix} The check ran past its time limit and has to finish in time before the work can go on. That alone does not show what was slow, or that the work caused it.`
        : `${noFix} The failing check has to pass before the work can go on.`;
    case WorkstreamFailure.RetryLimit:
      return `${noFix} What stopped it has to be sorted before the work can go on.`;
    case WorkstreamFailure.NoResult:
      return `${step} ended without giving its result, so it did not finish. What kept it from finishing has to be sorted before another run.`;
    case WorkstreamFailure.SessionFailed:
      return `${step}'s session stopped with an error. Whatever caused the error has to be cleared before another run can finish.`;
    case WorkstreamFailure.InstallBroken:
    case WorkstreamFailure.NoPnpm:
      return "The dependencies in this run's copy could not be set up. That has to work before a run can go on.";
    case WorkstreamFailure.LandingRefused:
      return 'The work is finished, but 10db could not deliver it. What stopped that has to be cleared first.';
    case WorkstreamFailure.BaseNotMerged:
      return 'The main branch could not be merged into this work. What this card names has to be cleared before the task can go on.';
    case WorkstreamFailure.Blocked:
      return `${step} reported that it is blocked. What it named has to be cleared, or the task changed, before another run.`;
    case WorkstreamFailure.HandoffLoop:
      return `${step} kept handing off with nothing changed. What stood in its way has to be cleared, or the task made smaller, before another run.`;
  }
}

/** Why the card recommends trying again for this kind of failure, or null where it recommends nothing. */
export function whyTryAgain(kind: WorkstreamFailure, timedOutOnly = false): string | null {
  switch (kind) {
    case WorkstreamFailure.GateFailed:
      return timedOutOnly
        ? 'A check that ran out of time can pass on another run.'
        : 'The failing check is specific, and the next try starts from it and its output.';
    case WorkstreamFailure.RejectedAtLimit:
      return 'The findings name what to change, so another try has something to work from.';
    case WorkstreamFailure.HandoffLoop:
      return 'The next try is told what stopped the last one, in the note below.';
    case WorkstreamFailure.BaseNotMerged:
      return 'Once the files named above no longer clash, another try merges the base and goes on.';
    case WorkstreamFailure.RetryLimit:
      return 'Another try gets fresh attempts at what stopped this one.';
    case WorkstreamFailure.Blocked:
    case WorkstreamFailure.InstallBroken:
    case WorkstreamFailure.LandingRefused:
    case WorkstreamFailure.NoPnpm:
    case WorkstreamFailure.NoResult:
    case WorkstreamFailure.NothingBuilt:
    case WorkstreamFailure.SessionFailed:
      return null;
  }
}

/** What a run 10db could not finish needs from the builder. */
export const ParkedNeed = {
  /** Nothing for now: the work is kept, and the card is not in Open. */
  Nothing: 'nothing',
  /** An answer only the builder has. */
  Answer: 'answer',
  /** Something in the way of another try, which only the builder can clear. */
  Clearing: 'clearing',
} as const;
export type ParkedNeed = (typeof ParkedNeed)[keyof typeof ParkedNeed];

/** A run 10db could not finish: why, in the builder's words, or the question it needs answered. */
export interface ParkedRun {
  readonly why: string;
  readonly needs: ParkedNeed;
}

const PARKED_TITLE: Record<ParkedNeed, string> = {
  [ParkedNeed.Nothing]: "10db couldn't finish a task",
  [ParkedNeed.Answer]: '10db needs an answer to finish a task',
  [ParkedNeed.Clearing]: "10db can't try a task again",
};
const PARKED_YOURS: Record<ParkedNeed, string> = {
  [ParkedNeed.Nothing]:
    'The work so far is kept. Nothing needs you now: try it again with a note, or close it, when it suits you.',
  [ParkedNeed.Answer]: 'Only you can answer this: put the answer in the note and try it again.',
  [ParkedNeed.Clearing]: 'Once that is out of the way, try it again.',
};

/** What the card of a run 10db could not finish says: what stopped it, and what 10db did before it gave up. */
export function couldNotFinishWords(
  parked: ParkedRun,
  /** How many times 10db tried it again by itself. */
  tries: number,
): {
  readonly title: string;
  readonly happened: string;
  readonly yours: string;
  /** The question, when it is too long for a card's sentence: the card then shows it whole. */
  readonly question: string | null;
} {
  const did =
    tries === 0
      ? ''
      : `10db tried it again ${tries === 1 ? 'once' : tries === 2 ? 'twice' : `${String(tries)} times`} by itself. `;
  const question =
    parked.needs === ParkedNeed.Answer && parked.why.length > CARD_SENTENCE_LIMIT
      ? parked.why
      : null;
  return {
    title: PARKED_TITLE[parked.needs],
    happened: question === null ? parked.why : "It can't go on without your answer.",
    yours: `${did}${PARKED_YOURS[parked.needs]}`,
    question,
  };
}

/** What a failed task's card asks: another try, more attempts, a run with a note, or nothing. */
export type FailedAsk = 'retry' | 'more' | 'change' | null;

/**
 * A failed task's card title: what happened to it, then the question when one of the answers is yes to it.
 * It never holds the task's title; the card's source line names the task.
 */
export function failedTitle(input: {
  readonly kind: WorkstreamFailure | undefined;
  readonly timedOutOnly: boolean;
  readonly ask: FailedAsk;
}): string {
  const said = ((): string => {
    switch (input.kind) {
      case WorkstreamFailure.GateFailed:
        return input.timedOutOnly ? "A task's checks timed out" : "A task's checks failed";
      case WorkstreamFailure.RejectedAtLimit:
        return 'A review rejected a task';
      case WorkstreamFailure.NothingBuilt:
        return 'A task made no changes';
      case WorkstreamFailure.NoResult:
        return 'A task ended without finishing';
      case WorkstreamFailure.SessionFailed:
        return "A task's session stopped with an error";
      case WorkstreamFailure.InstallBroken:
      case WorkstreamFailure.NoPnpm:
        return "A task couldn't install its packages";
      case WorkstreamFailure.LandingRefused:
        return "A finished task couldn't be delivered";
      case WorkstreamFailure.BaseNotMerged:
        return 'A task conflicts with the branch it merges into';
      case WorkstreamFailure.Blocked:
        return 'A task is blocked';
      case WorkstreamFailure.HandoffLoop:
        return 'A task keeps handing off with nothing changed';
      case WorkstreamFailure.RetryLimit:
        return 'A task keeps failing';
      case undefined:
        return 'A task failed';
    }
  })();
  switch (input.ask) {
    case 'retry':
      return `${said}. Try again?`;
    case 'more':
      return `${said}. Keep trying?`;
    case 'change':
      return `${said}. Run it again with a note?`;
    case null:
      return said;
  }
}
