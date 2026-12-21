import { capCardBody, type InboxOption } from '@10db/contracts';
import type { Json } from '@10db/db';
import { z } from 'zod';

/** The kinds of symptom a cause card can hold. Their allow-list is in `cause.ts`. */
export const SymptomKind = {
  Stuck: 'stuck',
  WaitsOn: 'waits-on',
  GateHold: 'gate-hold',
  GateCrash: 'gate-crash',
  ClaimWrite: 'claim-write',
  WorkspaceProposal: 'workspace-proposal',
} as const;
export type SymptomKind = (typeof SymptomKind)[keyof typeof SymptomKind];

/** The answers a cause card adds for the symptoms attached to it. */
export const CauseChoice = {
  RetryDependency: 'Retry Dependency',
  DropDependency: 'Drop Dependency',
  CancelWaiting: 'Cancel Waiting Tasks',
} as const;
export type CauseChoice = (typeof CauseChoice)[keyof typeof CauseChoice];

/** The detail key holding what is attached to a cause card. */
export const CAUSE_SYMPTOMS = 'causeSymptoms';

/** Lines shown on a cause card; the rest are only counted. */
export const CAUSE_LINES_SHOWN = 20;
/** Keys remembered, so a repeat past the shown lines changes nothing. */
export const CAUSE_KEYS_KEPT = 500;

export const CauseSymptoms = z.object({
  /** Every attached symptom's fold key: the count, and what makes a repeat a no-op. */
  keys: z.array(z.string()).max(CAUSE_KEYS_KEPT),
  /** The newest symptoms, newest first. */
  lines: z
    .array(z.object({ key: z.string(), line: z.string(), at: z.string() }))
    .max(CAUSE_LINES_SHOWN),
});
export type CauseSymptoms = z.infer<typeof CauseSymptoms>;

/** What a cause card holds, read back from the database: a boundary, so it is parsed. */
export function causeSymptomsOf(
  detail: Readonly<Record<string, Json>> | null | undefined,
): CauseSymptoms | null {
  const parsed = CauseSymptoms.safeParse(detail?.[CAUSE_SYMPTOMS]);
  return parsed.success && parsed.data.keys.length > 0 ? parsed.data : null;
}

/**
 * `held` with one symptom added, or its line replaced when its key is already there. A new one goes first
 * and counts; the lines shown and the keys kept are capped, the count past them still standing.
 */
export function withSymptom(
  held: CauseSymptoms | null,
  entry: { readonly key: string; readonly line: string; readonly at: string },
): CauseSymptoms {
  const was = held ?? { keys: [], lines: [] };
  const isNew = !was.keys.includes(entry.key);
  return {
    keys: isNew ? [...was.keys, entry.key].slice(-CAUSE_KEYS_KEPT) : was.keys,
    lines: isNew
      ? [entry, ...was.lines].slice(0, CAUSE_LINES_SHOWN)
      : was.lines.map((l) => (l.key === entry.key ? entry : l)),
  };
}

const HOLDING_UP = '\n\nHolding up: ';

/** `body` without the "Holding up" block `withHoldingUp` appends. */
export function withoutHoldingUp(body: string): string {
  const at = body.lastIndexOf(HOLDING_UP);
  return at === -1 ? body : body.slice(0, at);
}

/**
 * The detail key of a card whose body lists what an answer runs or approves. Its body is never cut, at its
 * raise or a later reword: the builder would approve what they can't see.
 */
export const WHOLE_BODY = 'wholeBody';

/**
 * `body` as a card stores it: cut to the card ceiling unless `detail` says to keep it whole. A "Holding up"
 * block it already ends in stays: the list is the card's own state, and bounded by `CAUSE_LINES_SHOWN`. A
 * raiser that compares its body with the stored one compares this.
 */
export function storedBody(body: string, detail?: Readonly<Record<string, Json>> | null): string {
  if (detail?.[WHOLE_BODY] === true) return body;
  const at = body.lastIndexOf(HOLDING_UP);
  return at === -1 ? capCardBody(body) : `${capCardBody(body.slice(0, at))}${body.slice(at)}`;
}

/** `body` ending in the list of what the card holds up, or as it was when nothing is attached. */
export function withHoldingUp(body: string, detail: Readonly<Record<string, Json>> | null): string {
  const base = withoutHoldingUp(body);
  const symptoms = causeSymptomsOf(detail);
  if (symptoms === null) return base;
  const count = symptoms.keys.length;
  const more = count - symptoms.lines.length;
  return [
    `${base}${HOLDING_UP}${String(count)} ${count === 1 ? 'task' : 'tasks'}`,
    ...symptoms.lines.map((l) => `- ${l.line}`),
    ...(more > 0 ? [`…and ${String(more)} more`] : []),
  ].join('\n');
}

/**
 * `held` keeping only the keys in `keep` and their lines, or null when none is left. The shown lines are
 * what the kept keys still have: a key past the shown lines has no line to bring back.
 */
export function withOnlySymptoms(
  held: CauseSymptoms | null,
  keep: ReadonlySet<string>,
): CauseSymptoms | null {
  if (held === null) return null;
  const keys = held.keys.filter((key) => keep.has(key));
  return keys.length === 0
    ? null
    : { keys, lines: held.lines.filter((line) => keep.has(line.key)) };
}

const CAUSE_OPTIONS: readonly InboxOption[] = [
  {
    label: CauseChoice.RetryDependency,
    description: 'Runs the failed task again, so the tasks waiting for it can start.',
  },
  {
    label: CauseChoice.DropDependency,
    description:
      'Lets the waiting tasks go on without it; one that needed its work fails and says so.',
  },
  {
    label: CauseChoice.CancelWaiting,
    description: 'Cancels every task waiting on it, and those waiting on them.',
  },
];

/** `options` without the answers a cause card adds. */
export function withoutCauseOptions(options: readonly InboxOption[]): InboxOption[] {
  return options.filter((o) => !CAUSE_OPTIONS.some((c) => c.label === o.label));
}

/** `options` with the cause answers first when anything is attached to the card, else without them. */
export function withCauseOptions(
  options: readonly InboxOption[],
  detail: Readonly<Record<string, Json>> | null,
): InboxOption[] {
  const rest = withoutCauseOptions(options);
  if (causeSymptomsOf(detail) === null) return rest;
  // A failed card's own Retry already runs the failed task again, so offering Retry Dependency too would
  // be the same answer twice. The label is the delivery card's `BatchCardChoice.Retry`; inbox never imports
  // delivery.
  const ownRetry = rest.some((o) => o.label === 'Retry' || o.label === 'Spend More Attempts');
  return [
    ...CAUSE_OPTIONS.filter((o) => !(ownRetry && o.label === CauseChoice.RetryDependency)),
    ...rest,
  ];
}
