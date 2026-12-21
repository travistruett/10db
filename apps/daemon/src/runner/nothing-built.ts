import { blockingFindings, clipText, findingBody, type StepResult } from '@10db/contracts';

/** How much of the blocker the card's title carries. */
const BLOCKER_CHARS = 140;

/** A blocker's text on one line, cut to the card's room; null when it has none. */
export function blockerLine(text: string | undefined): string | null {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  return line === '' ? null : clipText(line, BLOCKER_CHARS);
}

/** What a run that built nothing records as its failure: the blocker, said plainly. */
export function nothingBuiltReason(result: StepResult): string {
  const [first] = blockingFindings(result);
  // An older row's finding is its notes' headline, severity word and location included.
  const blocker = blockerLine(
    first === undefined ? undefined : findingBody({ severity: 'BLOCKING', ...first }),
  );
  return `Nothing was built: ${blocker ?? 'the review rejected the run and it made no changes'}`;
}

/** The failed card of a run that built nothing: its sentence, its body and why a note is the way on. */
export function nothingBuiltCard(blocker: string | null): {
  readonly happened: string;
  readonly body: string;
  readonly noteAdvice: string | null;
} {
  return {
    happened:
      blocker === null
        ? 'It ended with no changes at all.'
        : 'A review found a blocker before anything was built.',
    body: `${blocker === null ? '' : `${blocker}\n\n`}It ended with no changes at all, so there is nothing to ship. Run it again with a note that fixes what blocked it, or leave it on the Board.`,
    noteAdvice:
      blocker === null ? null : 'The blocker is quoted above; say in your note how to get past it.',
  };
}
