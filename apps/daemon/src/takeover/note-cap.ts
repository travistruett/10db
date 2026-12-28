import { cutWhole } from '@10db/contracts';

/** A note's longest length: a list of left-out skills can run to hundreds of lines. */
export const NOTE_MAX = 800;

/** Cuts a note to `NOTE_MAX` characters, never between the two halves of a surrogate pair. */
export function capNote(note: string): string {
  return note.length <= NOTE_MAX ? note : `${cutWhole(note, NOTE_MAX)}…`;
}
