import type { CheckedAgainst } from './check-against';
import type { TopicIdea } from './topic-idea';

/** The Check box as the builder left it when Customize… took the idea to the editor. */
export interface IdeaBox {
  readonly text: string;
  readonly idea: TopicIdea;
  readonly checked: CheckedAgainst;
}

// The editor is another route, so Home's box state would be gone on return; it is kept here between the two, tied
// to the draft the idea made. A box comes back only through that draft's Back: leaving by any other way drops it.
let kept: IdeaBox | null = null;
let draftId: string | null = null;
let returning = false;

/** Customize… keeps the box before it makes the draft. */
export function keepIdeaBox(box: IdeaBox): void {
  kept = box;
  draftId = null;
  returning = false;
}

/** The draft Customize… made: only that draft offers Back. */
export function claimIdeaBox(topicId: string): void {
  if (kept !== null) draftId = topicId;
}

/** A template's draft is made by the editor's route; it is the idea's draft when it is for the kept template. */
export function claimTemplateIdeaBox(topicId: string, starter: string | undefined): void {
  if (kept?.idea.kind === 'template' && kept.idea.starter === starter && draftId === null)
    draftId = topicId;
}

/** Whether this draft was made from the idea in the box, so it offers Back. */
export function hasKeptIdeaBox(topicId: string): boolean {
  return kept !== null && draftId === topicId;
}

/** The editor's Back: the next Home takes the box back. */
export function returnToIdeaBox(): void {
  returning = true;
}

/** The kept box when the editor's Back brought the builder to Home, else nothing. */
export function keptIdeaBox(): IdeaBox | null {
  return returning ? kept : null;
}

/** Home has read it, or the draft was saved or discarded: a later visit starts with an empty box. */
export function dropIdeaBox(): void {
  kept = null;
  draftId = null;
  returning = false;
}
