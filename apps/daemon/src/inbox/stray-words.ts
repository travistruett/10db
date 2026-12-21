import type { CardBrief } from '@10db/contracts';
import { fitSentence, fitTitle, lastParts } from './card-words';

/** The longest a file's name runs inside a sentence; a longer one is left to the card's body. */
const NAME_ROOM = 40;

/** A file as a sentence names it: its last two parts, or null when that is too long to sit in one. */
function fileIn(rel: string): string | null {
  const named = lastParts(rel.replace(/\s+/g, ' ').trim());
  return named.length > 0 && named.length <= NAME_ROOM ? named : null;
}

/** The title of the card for one file no task was working on; the card's source line and body name the file. */
export const STRAY_TITLE = 'A file changed that no task was working on';

/** The title of the card for several of them. */
export const strayBulkTitle = (count: number): string =>
  fitTitle(`${String(count)} files changed that no task was working on`);

/** The title of the card for one file written inside another task's claim. */
export const FOREIGN_CLAIM_TITLE = 'A task wrote in files another task holds';

/** The title of the card for several of them. */
export const foreignBulkTitle = (count: number): string =>
  fitTitle(`${String(count)} writes in files another task holds`);

/** The brief of the card for one file no task was working on. */
export function strayBrief(rel: string, left: boolean): CardBrief {
  const file = fileIn(rel);
  return {
    happened: fitSentence(
      file === null
        ? "A file was written outside every task's claimed files; its path is in Details."
        : `${file} was written outside every task's claimed files.`,
    ),
    yours:
      'Whether this write was expected is yours to say: no task was holding the file, so nothing else checked it.',
    did: [
      'Saw the file change while no task claimed it.',
      ...(left ? ['A failed task named it as it stopped.'] : []),
    ],
    ifLeft: '10db keeps flagging this file each time it changes, until you answer.',
  };
}

/** The brief of the card for several files no task was working on. */
export function strayBulkBrief(count: number): CardBrief {
  return {
    happened: fitSentence(
      `${String(count)} files were written outside every task's claimed files.`,
    ),
    yours:
      'Whether these writes were expected is yours to say: no task was holding the files, so nothing else checked them.',
    did: ['Saw the files change while no task claimed them.'],
    ifLeft: '10db keeps flagging them each time they change, until you answer.',
  };
}

/** The brief of the card for a guardrail file a task changed; `label` is the guardrail's own name. */
export function guardrailStrayBrief(label: string, rel: string): CardBrief {
  const file = fileIn(rel);
  return {
    happened: fitSentence(
      file === null
        ? `A task changed a file that runs outside the sandbox; its path is in Details.`
        : `A task changed ${file}, which runs outside the sandbox.`,
    ),
    yours: `Only you can say whether a task's change to your ${label} stays: it can change what runs outside the sandbox.`,
    did: ['Saw the file change and read its difference from the committed file.'],
    ifLeft: 'The change stays in the file, and 10db keeps flagging it until you answer.',
  };
}

/** The brief of the card for a file written inside another task's claim. */
export function foreignBrief(rel: string): CardBrief {
  const file = fileIn(rel);
  return {
    happened: fitSentence(
      file === null
        ? 'A file in another task’s claim was written by a task that does not hold it.'
        : `${file} was written by a task that does not hold its claim.`,
    ),
    yours:
      'A write that can change what runs is yours to judge: the task holding the claim would not have seen it.',
    did: ['Saw the file change inside a claim another task holds.'],
    ifLeft: '10db keeps flagging this file each time it changes, until you answer.',
  };
}

/** The brief of several of them. */
export function foreignBulkBrief(count: number): CardBrief {
  return {
    happened: fitSentence(
      `${String(count)} files were written by tasks that do not hold their claims.`,
    ),
    yours:
      'A write that can change what runs is yours to judge: the tasks holding the claims would not have seen them.',
    did: ['Saw the files change inside claims other tasks hold.'],
    ifLeft: '10db keeps flagging them each time they change, until you answer.',
  };
}

/** The brief of the card raised again for a file that changed after its card was raised. */
export function changedSinceBrief(): CardBrief {
  return {
    happened: 'The file changed after the card was raised, so this card shows what it holds now.',
    yours:
      'Whether the new content is expected is yours to say: an answer to the old card did nothing.',
    did: ['Read the file again and found it different from the card you answered.'],
    ifLeft: '10db keeps flagging the file each time it changes, until you answer.',
  };
}

/** The brief of the card raised again when the file could not be put back. */
export function notRevertedBrief(): CardBrief {
  return {
    happened: "10db could not put the file back, so the task's change is still there.",
    yours:
      'Only you can say what to do with a change 10db could not undo: the file is still as the task left it.',
    did: ['Tried to put the file back and left it as it was.'],
    ifLeft: '10db keeps flagging the file until you answer.',
  };
}
