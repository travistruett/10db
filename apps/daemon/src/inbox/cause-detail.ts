import type { InboxOption } from '@10db/contracts';
import type { Json } from '@10db/db';
import { z } from 'zod';

/** The answers a cause card adds for the symptoms attached to it. */
export const CauseChoice = { RetryDependency: 'Retry Dependency' } as const;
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

const HOLDING_UP = '\n\nHolding up: ';

/** `body` without the "Holding up" block `withHoldingUp` appends. */
export function withoutHoldingUp(body: string): string {
  const at = body.lastIndexOf(HOLDING_UP);
  return at === -1 ? body : body.slice(0, at);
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

const RETRY_DEPENDENCY: InboxOption = {
  label: CauseChoice.RetryDependency,
  description: 'Runs the failed task again, so the tasks waiting for it can start.',
};

/** `options` with Retry Dependency among them when anything is attached to the card. */
export function withCauseOptions(
  options: readonly InboxOption[],
  detail: Readonly<Record<string, Json>> | null,
): InboxOption[] {
  if (causeSymptomsOf(detail) === null || options.some((o) => o.label === RETRY_DEPENDENCY.label))
    return [...options];
  return [RETRY_DEPENDENCY, ...options];
}
