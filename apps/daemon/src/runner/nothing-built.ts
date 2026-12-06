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
