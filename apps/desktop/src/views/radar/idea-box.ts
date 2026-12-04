import type { CheckedAgainst } from './check-against';
import type { TopicIdea } from './topic-idea';

/** The Check box as the builder left it when Customize… took the idea to the editor. */
export interface IdeaBox {
  readonly text: string;
  readonly idea: TopicIdea;
  readonly checked: CheckedAgainst;
}

// The editor is another route, so Home's box state would be gone on return; it is kept here between the two. A
// box comes back only through the editor's Back: leaving by any other way drops it.
let kept: IdeaBox | null = null;
let returning = false;

/** Customize… keeps the box before it opens the editor. */
export function keepIdeaBox(box: IdeaBox): void {
  kept = box;
  returning = false;
}

/** Whether the editor was opened from an idea, so it offers Back. */
export function hasKeptIdeaBox(): boolean {
  return kept !== null;
}

/** The editor's Back: the next Home takes the box back. */
export function returnToIdeaBox(): void {
  returning = true;
}

/** The kept box when the editor's Back brought the builder to Home, else nothing. */
export function keptIdeaBox(): IdeaBox | null {
  return returning ? kept : null;
}

/** Home has read it: a later visit starts with an empty box. */
export function dropIdeaBox(): void {
  kept = null;
  returning = false;
}
