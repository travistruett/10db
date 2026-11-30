import { clipText, findingBody, parseFindings } from '@10db/contracts';

/** How much of the blocker the card's title carries. */
const BLOCKER_CHARS = 140;

/** The blocker a reviewer named in a rejection, in its own words, or null when it named none. */
export function nothingBuiltBlocker(summary: string): string | null {
  const first = parseFindings(summary)[0];
  const text = first === undefined ? '' : findingBody(first).replace(/\s+/g, ' ').trim();
  return text === '' ? null : clipText(text, BLOCKER_CHARS);
}

/** What a run that built nothing records as its failure: the blocker, said plainly. */
export function nothingBuiltReason(summary: string): string {
  return `Nothing was built: ${nothingBuiltBlocker(summary) ?? 'the review rejected the run and it made no changes'}`;
}
