import { SecondOpinionInclude, SecondOpinionLens, type SecondOpinionBody } from '@10db/contracts';

/** The lens as the dialog's control and the card word it. */
export const LENS_LABEL: Readonly<Record<SecondOpinionLens, string>> = {
  [SecondOpinionLens.Review]: 'Review It',
  [SecondOpinionLens.PokeHoles]: 'Poke Holes',
  [SecondOpinionLens.Question]: 'Answer a Question',
};

/** What each thing to send is called, with a note where a tick sends more than its name says. */
export const INCLUDE_LABEL: Readonly<
  Record<SecondOpinionInclude, { readonly label: string; readonly note?: string }>
> = {
  [SecondOpinionInclude.Plan]: { label: 'The plan tasks' },
  [SecondOpinionInclude.Mockups]: { label: 'The mock-ups' },
  [SecondOpinionInclude.Files]: { label: 'The files you dropped in' },
  [SecondOpinionInclude.Repository]: { label: 'The repository' },
  [SecondOpinionInclude.Diff]: { label: 'The changes so far' },
  [SecondOpinionInclude.Conversation]: {
    label: 'The conversation',
    note: 'includes tool output',
  },
};

/** The state's card line while there is no result: the words after the lens. */
export function opinionTitle(opinion: Pick<SecondOpinionBody, 'model' | 'effort'>): string {
  return [opinion.model, opinion.effort].filter((part) => part !== null).join(' · ');
}

/** What was left out of the snapshot, as the card says it; null when nothing was. */
export function leftOutLine(omitted: readonly string[]): string | null {
  return omitted.length === 0 ? null : `Left out: ${omitted.join('; ')}`;
}
