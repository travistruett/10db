import type { z } from 'zod';

/**
 * Where an unproven acceptance criterion is settled, decided before the landed sweep files a fix task:
 * - `code`: a change to this repository's files can make it true, so a fix task may be filed for it;
 * - `builder`: only the builder can prove it (by hand, in a browser, this Mac under load, a live or paid run, a
 *   sign-in, a published release), so it becomes a step of the task's QA checklist;
 * - `outside`: its proof lives outside the checkout (a spec, a plan, a note, any path beyond the repository), so it
 *   becomes a checklist step carrying the text the lane drafted;
 * - `void`: it states a process 10db runs itself, or names code that no longer exists, so it is marked void.
 */
export const CriterionClass = {
  Code: 'code',
  Builder: 'builder',
  Outside: 'outside',
  Void: 'void',
} as const;
export type CriterionClass = (typeof CriterionClass)[keyof typeof CriterionClass];

/** A thing a process criterion names: a check run, or a review. */
const PROCESS_ITEM = String.raw`(?:(?:the\s+)?(?:related|relevant|changed|affected|full|whole|touched)\s+)*(?:(?:the\s+)?(?:checks?|tests?|test\s+suite|suite|type[\s-]?checks?|lint(?:ing)?|linters?|format(?:ting)?|precheck|gate)|(?:an?\s+|the\s+)?(?:independent\s+)?(?:code\s+)?reviews?)`;
const PROCESS_LIST = String.raw`${PROCESS_ITEM}(?:\s*(?:,\s*and|,|and|&)\s*${PROCESS_ITEM})*`;

/**
 * A criterion that only names running checks or a review, and says nothing a change could make true: the whole
 * criterion is the list, with at most a verb before it and "pass" after it. "A lint rule rejects X" and "run the
 * tests for X: the new test fails without the fix" say what should be true of the code, so they are not here.
 */
const PROCESS_ONLY: readonly RegExp[] = [
  new RegExp(
    String.raw`^\s*(?:(?:run|runs|running|ran)\s+)?${PROCESS_LIST}(?:\s+(?:pass(?:es)?|(?:is|are)\s+(?:green|clean|passing)|(?:is|are)\s+(?:run|done)|has\s+(?:been\s+)?(?:run|done)))?\s*\.?\s*$`,
    'i',
  ),
  /^\s*(?:the\s+(?:change|diff|work|code|pr|pull\s+request)\s+(?:is|has\s+been|was)\s+)?(?:independently\s+)?reviewed(?:\s+by\s+[^.]{0,60})?\s*\.?\s*$/i,
];

/** Whether `criterion` only names a process (running checks, lint or a review), which no change can make true. */
export function processOnly(criterion: string): boolean {
  return PROCESS_ONLY.some((p) => p.test(criterion));
}

/** A document of the builder's notes. Plain "plan" is left out, since a product can have plans, and so is an API's spec. */
const DOCUMENT = String.raw`(?:(?<!\b(?:api|openapi|test)\s)spec|(?:implementation|design)\s+plan|research\s+note)`;

/** A document's path under a home folder or a volume, dot folders aside: those hold what programs write. */
const NOTES_PATH = String.raw`(?:~|/(?:Users|home|Volumes)/[\w.-]+)/(?!\.)(?:[\w./-]*\.(?:mdx?|txt|pdf)|(?:[\w./-]*/)?(?:notes|specs|plans|research))`;

/**
 * Proof that lives outside the checkout: a spec, implementation plan or research note that "gives" or "says" the
 * thing, or whose table is the proof; a notes file that does; or a statement about who wrote a pull request's content.
 * A match keeps a criterion from ever being fixed, so only a document that is itself the source of the proof matches:
 * "worktrees go under ~/.10db" and "the plan page lists its tasks" are the judge's to place.
 */
const OUTSIDE_REPOSITORY: readonly RegExp[] = [
  new RegExp(String.raw`\b${DOCUMENT}\s+(?:gives|says|states)\b`, 'i'),
  new RegExp(String.raw`\b${DOCUMENT}'s\s+(?:table|numbers|figures)\b`, 'i'),
  new RegExp(
    String.raw`(?:^|[\s("'\x60])${NOTES_PATH}["'\x60]?\s+(?:gives?|says?|states?|lists?|names?)\b`,
    'i',
  ),
  /\b(?:pr|pull\s+request)\s+names\s+who\s+wrote\b/i,
];

/** Whether `criterion`'s proof lives outside this repository's checkout. */
export function outsideRepository(criterion: string): boolean {
  return OUTSIDE_REPOSITORY.some((p) => p.test(criterion));
}

/**
 * The class the closed tables settle for `criterion`: void for a process, outside for a proof beyond the checkout,
 * or null when the tables don't decide (the builder table of `hands.ts` and the judge come next).
 */
export function criterionClassByTable(criterion: string): 'void' | 'outside' | null {
  if (processOnly(criterion)) return CriterionClass.Void;
  if (outsideRepository(criterion)) return CriterionClass.Outside;
  return null;
}

/** Why a criterion that only names a process is refused when a task is made or edited. */
export function processOnlyRefusal(criterion: string): string {
  return `"${criterion}" only names a process (running checks, lint or a review), which 10db runs itself and no change can make true. Say what should be true of the code instead.`;
}

/** The refusal for the first process-only criterion in `criteria`, or null when none is. */
export function processOnlyProblem(criteria: readonly string[]): string | null {
  const found = criteria.find(processOnly);
  return found === undefined ? null : processOnlyRefusal(found);
}

/** A list of acceptance criteria that names no process-only one: what a task is created or edited with. */
export const noProcessOnlyCriteria = (criteria: readonly string[]): boolean =>
  processOnlyProblem(criteria) === null;

/** The zod refinement message for a list that holds a process-only criterion. */
export const processOnlyIssue = {
  error: (issue: { readonly input?: unknown }): string =>
    processOnlyProblem(Array.isArray(issue.input) ? issue.input.map(String) : []) ??
    'A criterion only names a process',
} as const;

/** `schema`, an array of criteria, refusing one that only names a process: for what someone writes, never for a stored task. */
export const refuseProcessOnly = <T extends z.ZodType<string[]>>(schema: T): T =>
  schema.refine(noProcessOnlyCriteria, processOnlyIssue);
