import { z } from 'zod';
import type { InboxItemDto } from '@10db/contracts';

/** The kinds of card whose answers are Spend More Attempts, Change the Task and Drop It. */
const OutOfMoves = z.object({
  kind: z.enum(['gate', 'run', 'recovery', 'ci', 'stall', 'nothing_built', 'unproven']),
  batchId: z.string().nullable(),
});

/** What the three stored answers do on each kind of card, in the words of that kind. */
const WORDS: Readonly<
  Record<z.infer<typeof OutOfMoves>['kind'], Readonly<Record<string, string>>>
> = {
  gate: {
    'Spend More Attempts': 'Try More Fixes',
    'Change the Task': 'Fix With a Note',
    'Drop It': 'Drop This Work',
  },
  ci: {
    'Spend More Attempts': 'Run the Checks Again',
    'Change the Task': 'Run Them With a Note',
    'Drop It': 'Close the Pull Request',
  },
  stall: {
    'Spend More Attempts': 'Restart It',
    'Change the Task': 'Restart With a Note',
    'Drop It': 'Cancel the Run',
  },
  nothing_built: {
    'Change the Task': 'Run It Again With a Note',
    'Drop It': 'Leave It on the Board',
  },
  unproven: {
    'Spend More Attempts': 'File a Fix Task',
    'Change the Task': 'File a Fix With a Note',
    'Drop It': 'Stop Checking These',
  },
  run: {
    'Spend More Attempts': 'Run It Again',
    'Change the Task': 'Run It Again With a Note',
    'Drop It': 'Cancel the Task',
  },
  recovery: {
    'Spend More Attempts': 'Run It Again',
    'Change the Task': 'Run It Again With a Note',
    'Drop It': 'Cancel the Task',
  },
};

/**
 * The words of one of an out-of-moves card's answers, read from the card's kind: the stored `Drop It` cancels a
 * run, closes a pull request, drops a batch's work or leaves a task on the Board, depending on the card. Null for
 * any other card or answer. A task in a batch is left out of it rather than cancelled.
 */
export function outOfMovesWords(item: InboxItemDto, label: string): string | null {
  // The detail is JSON read back from the daemon: a boundary, so parse it.
  const parsed = OutOfMoves.safeParse(item.detail?.['outOfMoves']);
  if (!parsed.success) return null;
  const { kind, batchId } = parsed.data;
  if (label === 'Drop It' && batchId !== null && (kind === 'run' || kind === 'recovery'))
    return 'Leave It Out';
  return WORDS[kind][label] ?? null;
}
