import { z } from 'zod';
import { CriterionClass } from './criterion-class';
import { TaskId } from './ids';
import { RIGOR_FIGURES_PERIODS } from './rigor-figures';

/** What the acceptance check read of one criterion. `unread` is a call that gave no answer. */
export const AcceptanceVerdict = {
  Met: 'met',
  NotMet: 'not_met',
  Unclear: 'unclear',
  Unread: 'unread',
} as const;
export type AcceptanceVerdict = (typeof AcceptanceVerdict)[keyof typeof AcceptanceVerdict];

/**
 * Why a criterion that was not shown met still lets the task finish: no one can prove it before the merge, or it is
 * a product call the builder answers when the change is in their hands.
 */
export const CriterionStanding = { Unprovable: 'unprovable', ProductCall: 'product_call' } as const;
export type CriterionStanding = (typeof CriterionStanding)[keyof typeof CriterionStanding];

export const AcceptanceCriterionResult = z.object({
  criterion: z.string().min(1),
  verdict: z.enum(['met', 'not_met', 'unclear', 'unread']),
  /** Which call read it, and how sure it was: "read as not met (0.86, second opinion)". */
  note: z.string(),
  /**
   * Absent on rows stored before standings were recorded, and on a criterion that has none. Exact, so a result
   * stays plain JSON for the inbox detail it is stored in.
   */
  standing: z.enum(CriterionStanding).exactOptional(),
  /**
   * Where an open criterion is settled (`criterion-class.ts`). Absent on a met criterion, on rows stored before
   * classes were recorded, and where code can make it true and no table or answer said otherwise.
   */
  class: z.enum(CriterionClass).exactOptional(),
  /** What the lane wrote for the builder's checklist when the proof lives outside the repository or in their hands. */
  drafted: z.string().exactOptional(),
});
export type AcceptanceCriterionResult = z.infer<typeof AcceptanceCriterionResult>;

/**
 * One check a merged change left open, on `GET /tasks/:taskId/open-checks`: what the last read made of it and what it
 * found, ready to print. The task's drawer is the only place that says it.
 */
export const OpenCheckDto = z.object({
  criterion: z.string(),
  verdict: z.enum(['not_met', 'unclear', 'unread']),
  found: z.string(),
});
export type OpenCheckDto = z.infer<typeof OpenCheckDto>;

export const AcceptanceDetail = z.object({
  criteria: z.array(AcceptanceCriterionResult),
  /** Set when the change likely does something the task didn't ask for. */
  unasked: z.string().nullable(),
  /** True only on the pass that sent the run back: the one row that is fix evidence. */
  sentBack: z.boolean(),
  /** Whether a Review followed the run when the check read it; null on a row stored before it was recorded. */
  reviewFollows: z.boolean().nullable().default(null),
  /**
   * True on a card that asks the builder to try the change once it is in their hands: the criteria it lists are
   * ones only they can check, and the card says what to do. False on every other acceptance card.
   */
  tryIt: z.boolean().default(false),
  /**
   * True on the row 10db wrote when the change landed: it copies the run's last read and replaces each
   * measurement criterion 10db times itself with the landing's numbers.
   */
  atLanding: z.boolean().exactOptional(),
});
export type AcceptanceDetail = z.infer<typeof AcceptanceDetail>;

/** What the acceptance check read, before the run's move and the plan around it are known. */
export type AcceptanceRead = Omit<
  AcceptanceDetail,
  'sentBack' | 'reviewFollows' | 'tryIt' | 'atLanding'
>;

/**
 * The answers to an acceptance card: accept the criteria without proof, send the work back with a note, or drop
 * the criteria from the task. Only the builder gives Accept or Drop: the daemon refuses both from an agent or a
 * rule, since either one lowers the bar. A card raised before Drop existed offers only the first two.
 */
export const AcceptanceChoice = { Accept: 'accept', SendBack: 'send_back', Drop: 'drop' } as const;
export type AcceptanceChoice = (typeof AcceptanceChoice)[keyof typeof AcceptanceChoice];

/** Whether acceptance is checking, and when it is not, why. */
export const AcceptanceChecking = z.discriminatedUnion('on', [
  z.object({ on: z.literal(true) }),
  z.object({ on: z.literal(false), reason: z.enum(['no_account', 'off']) }),
]);
export type AcceptanceChecking = z.infer<typeof AcceptanceChecking>;

/** One run behind a Board count: the task, when it happened, and for a send-back who sent it back. */
export const AcceptanceRow = z.object({
  taskId: TaskId,
  title: z.string(),
  at: z.string(),
  by: z.string().optional(),
});
export type AcceptanceRow = z.infer<typeof AcceptanceRow>;

/** The Board's acceptance counts for the last `days` days, and the newest rows behind each. */
export const AcceptanceFigures = z.object({
  days: z.number().int(),
  completed: z.number().int(),
  sentBack: z.number().int(),
  sentToYou: z.number().int(),
  rows: z.object({
    completed: z.array(AcceptanceRow),
    sentBack: z.array(AcceptanceRow),
    sentToYou: z.array(AcceptanceRow),
  }),
  checking: AcceptanceChecking,
});
export type AcceptanceFigures = z.infer<typeof AcceptanceFigures>;

/** The query string of `GET /projects/:projectId/acceptance-figures`: the same periods as the rigor figures. */
export const AcceptanceFiguresQuery = z.strictObject({
  days: z.coerce.number().pipe(z.literal(RIGOR_FIGURES_PERIODS)).default(7),
});
export type AcceptanceFiguresQuery = z.output<typeof AcceptanceFiguresQuery>;

/** What a card says of a criterion the second reading found the change does not do. */
export const NOT_MET_NOTE = "the change doesn't appear to do this";
/** What a card says of a criterion the second reading could not settle either way. */
export const UNCLEAR_NOTE = "the change doesn't show whether this is done";
/** What a card says of a criterion the second reading gave no answer for. */
export const UNREAD_NOTE = "10db couldn't read this one";

/** The notes cards stored before they said what was found, each as the start of the stored note. */
const LEGACY_NOTES: readonly (readonly [string, string])[] = [
  ['read as not met', NOT_MET_NOTE],
  ['unclear', UNCLEAR_NOTE],
  ['no answer', UNREAD_NOTE],
];

/** What a card says was found for a criterion: its note, with an older stored fallback reworded. */
export function foundNote(note: string): string {
  return LEGACY_NOTES.find(([legacy]) => note.startsWith(legacy))?.[1] ?? note;
}
