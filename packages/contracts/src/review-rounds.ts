import { z } from 'zod';
import { cutWhole } from './entities';
import { sendsBack } from './send-back';
import { REVIEW_ROLES, StepRole, Verdict } from './states';
import { FOLLOW_UPS_HEADING, StepFinding, type StepResult, type WorkstreamStep } from './steps';

/** Times the gate or the builder may send the work back. */
export const FIX_ATTEMPT_LIMIT = 3;

/**
 * Whether a reviewer's rejection is at the limit: the step was sent back `sentBack` times already, and
 * this rejection would be one more than its rigor's `rounds` allow.
 */
export function atRoundLimit(sentBack: number, rounds: number): boolean {
  return sentBack + 1 > rounds;
}

/** The longest headline a finding keeps; the full review has the rest. */
const HEADLINE_CHARS = 240;

export const Finding = z.object({
  /** The severity word the reviewer wrote, such as BLOCKING; null when it wrote none. */
  severity: z.string().nullable(),
  /** `file:line` (or `file:from-to`) as the reviewer wrote it; null when it named none. */
  location: z.string().nullable(),
  text: z.string(),
});
export type Finding = z.infer<typeof Finding>;

// `\S` after the spaces, so no tab can match both `\s+` and the text: a long run of tabs stays linear.
const NUMBERED = /^\s*\d+[.)]\s+(\S.*)?$/;
const SEVERITY_WORD =
  /\b(BLOCKING|BLOCKER|CRITICAL|MAJOR|MINOR|NIT|NOTE|WARNING|INFO|HIGH|MEDIUM|LOW)\b/;
const SEVERITY_TAG =
  /[[(]\s*(blocking|blocker|critical|major|minor|nit|note|warning|info|high|medium|low)\s*[\])]/i;
// A path with an extension, then a line or a line range; `host:8080` has no extension to match.
const LOCATION =
  /(?<![\w/.@-])((?:[\w@.-]+\/)*[\w@-][\w@.-]*\.[A-Za-z][A-Za-z0-9]*):(\d+)(?:[-–](\d+))?/;

/** The token a finding's severity was read from: a bracketed tag first, else a capitalised word. */
const severityMatch = (headline: string): RegExpExecArray | null =>
  SEVERITY_TAG.exec(headline) ?? SEVERITY_WORD.exec(headline);

function severityOf(headline: string): string | null {
  return severityMatch(headline)?.[1]?.toUpperCase() ?? null;
}

function locationOf(text: string): string | null {
  const match = LOCATION.exec(text);
  if (!match) return null;
  const [, file, from, to] = match;
  return to ? `${file ?? ''}:${from ?? ''}-${to}` : `${file ?? ''}:${from ?? ''}`;
}

function findingOf(lines: readonly string[]): Finding {
  const headline = (lines[0] ?? '').trim();
  const text =
    headline.length > HEADLINE_CHARS ? `${cutWhole(headline, HEADLINE_CHARS - 1)}…` : headline;
  return { severity: severityOf(headline), location: locationOf(lines.join('\n')), text };
}

/**
 * A step's own notes, without the list of follow-up tasks 10db appends after them. The follow-ups are
 * separate tasks, so they are not findings for the next round or for the fix to address.
 */
export function findingNotes(summary: string): string {
  const at = summary.indexOf(`\n${FOLLOW_UPS_HEADING}`);
  return at === -1 ? summary : summary.slice(0, at).trimEnd();
}

/** The criterion a retry-limit follow-up carries for a finding, and a task that fixes it repeats. */
export const fixedCriterion = (text: string): string => `Fixed: ${text}`;

/**
 * The findings in a review's notes. The reviewer persona writes each finding as a numbered note
 * (`1. BLOCKING path:line ...`); a finding's severity and location are what it wrote. Notes with no
 * numbering are one finding; text before the first number is not a finding.
 */
export function parseFindings(summary: string): Finding[] {
  const items: string[][] = [];
  const notes = findingNotes(summary);
  for (const line of notes.split('\n')) {
    const start = NUMBERED.exec(line);
    if (start) items.push([start[1] ?? '']);
    else items.at(-1)?.push(line);
  }
  if (items.length === 0) {
    const lines = notes.split('\n').filter((l) => l.trim() !== '');
    return lines.length === 0 ? [] : [findingOf(lines)];
  }
  return items.map(findingOf);
}

/**
 * A finding's sentence without the severity and location a view shows apart. The whole headline
 * when nothing would be left.
 */
export function findingBody(finding: Finding): string {
  let text = finding.text;
  // The same token the severity was read from, so a word that only contains it stays whole.
  const severity = finding.severity ? severityMatch(text) : null;
  if (severity)
    text = text.slice(0, severity.index) + text.slice(severity.index + severity[0].length);
  if (finding.location) text = text.replace(finding.location, '');
  const body = text.replace(/^[\s:,\-–—`'"()[\]]+/, '').trim();
  return body === '' ? finding.text : body;
}

/** One verdict a review, plan review or QA step gave, with the step that gave it. */
export interface ReviewRound {
  readonly stepIndex: number;
  readonly role: StepRole;
  readonly personaName: string;
  readonly result: StepResult;
}

/**
 * Every verdict the steps gave, newest first: the results a step kept when it ran again, then the
 * one it holds now. A plan carries no verdict, so it is no round.
 */
export function reviewRounds(steps: readonly WorkstreamStep[]): ReviewRound[] {
  const rounds = steps.flatMap((step, stepIndex) =>
    step.role === StepRole.Implement
      ? []
      : [...step.earlier, ...(step.result ? [step.result] : [])]
          .filter((result) => result.verdict !== null)
          .map((result) => ({ stepIndex, role: step.role, personaName: step.personaName, result })),
  );
  // Reversed first, so rounds stamped in the same instant stay newest first (the sort is stable).
  return rounds.reverse().sort((a, b) => b.result.at.localeCompare(a.result.at));
}

/**
 * The round a review step is on: one more than the rejections it has already given, leaving out the ones
 * that joined a fix already asked for.
 */
export function reviewRound(step: { readonly earlier: readonly StepResult[] }): number {
  return (
    1 +
    step.earlier.filter(
      (result, i) =>
        result.verdict === Verdict.Reject && !joinsFix(result, step.earlier.slice(0, i)),
    ).length
  );
}

/** The classes a step's earlier rejections sent back to be fixed. */
export function classesBeingFixed(earlier: readonly StepResult[]): ReadonlySet<string> {
  return new Set(
    earlier
      // Blockers the judge let wait were never sent back, so nothing is fixing their class.
      .filter(sendsBack)
      .flatMap(blockingFindings)
      .flatMap((finding) => (finding.class ? [finding.class] : [])),
  );
}

/**
 * Whether a rejection only reports instances missed of classes `earlier` already sent back: it joins that fix
 * and uses no review round. A blocker that names an earlier one is a fix that failed, so it counts, and one
 * blocker that counts makes the whole rejection a round.
 */
export function joinsFix(result: StepResult, earlier: readonly StepResult[]): boolean {
  if (result.verdict !== Verdict.Reject) return false;
  const fixing = classesBeingFixed(earlier);
  const blockers = blockingFindings(result);
  return blockers.length > 0 && blockers.every((finding) => isMissedInstance(finding, fixing));
}

/** Whether a blocker is an instance the reviewer missed of a class in `fixing`, not an earlier blocker again. */
export const isMissedInstance = (finding: StepFinding, fixing: ReadonlySet<string>): boolean =>
  finding.earlier === null && finding.class ? fixing.has(finding.class) : false;

/** The blockers of one class, each with the number `earlier` names it by; a blocker with no class stands alone. */
export interface FindingClass<F> {
  readonly class: string | null;
  readonly instances: readonly { readonly number: number; readonly finding: F }[];
}

/** A review's blockers by class, in the order each class first appears. */
export function groupByClass<F extends { readonly class: string | null }>(
  blockers: readonly F[],
): FindingClass<F>[] {
  const groups = new Map<string, { number: number; finding: F }[]>();
  blockers.forEach((finding, i) => {
    const number = i + 1;
    // A class is lowercase and never starts with a digit, so a number is no class's key.
    const key = finding.class ?? String(number);
    groups.set(key, [...(groups.get(key) ?? []), { number, finding }]);
  });
  return [...groups.values()].map((instances) => ({
    class: instances[0]?.finding.class ?? null,
    instances,
  }));
}

/**
 * The blocking findings of a result: the structured ones, or for a row stored without them, every
 * parsed finding of a rejection (an approval has none).
 */
export function blockingFindings(result: StepResult): StepFinding[] {
  if (result.findings !== undefined && result.findings.length > 0)
    return result.findings.filter((finding) => finding.blocking);
  if (result.verdict !== Verdict.Reject) return [];
  return parseFindings(result.summary).map((finding) => ({
    blocking: true,
    class: null,
    location: finding.location,
    text: finding.text,
    earlier: null,
    fromFix: false,
    newRisk: null,
  }));
}

/** The findings a reviewer sorted as not blocking; a result stored without findings has none. */
export function nonBlockingFindings(result: StepResult): StepFinding[] {
  return (result.findings ?? []).filter((finding) => !finding.blocking);
}

/**
 * Why a review's findings are refused, or null when they stand. The first rule that matches wins, and
 * each answer names the finding it is about, so the reviewer can correct it and call again.
 */
export function findingsRefusal(input: {
  readonly role: StepRole;
  readonly verdict: Verdict | null;
  readonly findings: readonly StepFinding[];
  readonly round: number;
  readonly earlierBlockers: number;
  /** The classes already sent back: a missed instance of one is in scope on any round. */
  readonly fixingClasses: ReadonlySet<string>;
}): string | null {
  const { findings, round } = input;
  if (!REVIEW_ROLES.includes(input.role))
    return findings.length > 0 ? 'Only a review, plan review or QA step sends findings.' : null;
  const numbered = findings.map((finding, n) => ({ finding, number: String(n + 1) }));
  const blockers = numbered.filter(({ finding }) => finding.blocking);
  if (input.verdict === Verdict.Reject && blockers.length === 0)
    return 'A rejection needs at least one finding with blocking: true; approve if nothing blocks.';
  const first = blockers[0];
  if (input.verdict === Verdict.Approve && first)
    return `An approval cannot carry a blocking finding; reject, or mark finding ${first.number} blocking: false.`;
  const unscoped =
    round >= 2
      ? blockers.find(
          ({ finding }) =>
            finding.earlier === null &&
            !finding.fromFix &&
            finding.newRisk === null &&
            !isMissedInstance(finding, input.fixingClasses),
        )
      : undefined;
  if (unscoped)
    return `Finding ${unscoped.number} blocks without saying why on round ${String(round)}; set earlier, fromFix or newRisk, name a class already being fixed, or mark it blocking: false.`;
  for (const { finding, number } of numbered) {
    if (finding.earlier === null) continue;
    if (round < 2)
      return `Finding ${number} names an earlier finding, but this is round 1; leave earlier out.`;
    if (finding.earlier > input.earlierBlockers)
      return `Finding ${number} names earlier finding ${String(finding.earlier)}, but your earlier rejection had ${String(input.earlierBlockers)} blocking findings.`;
  }
  const stray = numbered.find(
    ({ finding }) => !finding.blocking && (finding.earlier !== null || finding.newRisk !== null),
  );
  if (stray)
    return `Finding ${stray.number} is not blocking, so it cannot set earlier or newRisk; leave them out.`;
  return null;
}

/** The `detail` key of a failed workstream's card when a reviewer's rejection ended it. */
export const REVIEW_CARD_DETAIL = 'reviewRejection';

/** The answer that ships a task whose review stopped it, as it stands: the card shows what the review found first. */
export const SHIP_ANYWAY_CHOICE = 'Ship anyway';

/** What that card shows of the review that failed the workstream; the summary is the whole review. */
export const ReviewCardDetail = z.object({
  role: z.enum(StepRole),
  personaName: z.string(),
  at: z.iso.datetime(),
  findings: z.array(Finding),
  /** The review's blocking findings as it recorded them, when it did; older cards have none. */
  structured: z.array(StepFinding).default([]),
  summary: z.string(),
});
export type ReviewCardDetail = z.infer<typeof ReviewCardDetail>;
