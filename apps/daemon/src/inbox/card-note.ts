import { isFromAgent } from '@10db/contracts';

/**
 * A task's description with the note left on the card that filed it, so whoever works on the task reads it. An
 * agent's note comes under its own mark (`fromAgent`), so it is never read as the builder's.
 */
export function withCardNote(description: string, note: string | undefined): string {
  if (note === undefined || note.trim() === '') return description;
  const said = isFromAgent(note) ? note : `The builder's note when filing it:\n${note.trim()}`;
  return `${description}\n\n${said}`;
}
