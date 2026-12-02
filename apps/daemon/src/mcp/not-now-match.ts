import { clipText } from '@10db/contracts';
import type { AnsweredNoCandidate } from '@10db/db';
import { wordOverlap } from './follow-up-match';

/** The share of words two titles must have in common for one proposal to ask for the other's work again. */
const SAME_WORK_TITLE = 0.4;
/** The share two whole texts, title and body, must have in common. */
const SAME_WORK_TEXT = 0.3;

/** A slash-joined token, such as `~/Projects/agent-os` or `src/a/b.ts`. */
const SLASH_WORDS = /[\w.~-]*(?:\/[\w.~-]+)+/g;

/** The paths a text names: slash-joined tokens deep, home-relative or with an extension, so "and/or" is not one. */
function pathsOf(text: string): Set<string> {
  const tokens = text.match(SLASH_WORDS) ?? [];
  return new Set(
    tokens.filter((t) => t.startsWith('~') || t.includes('.') || t.split('/').length > 2),
  );
}

/**
 * The earlier proposal of the same lane, answered Not Now, that a new one asks for again: it names a path the
 * earlier one named, or its title or its whole text reads enough like the earlier one's. Words are compared,
 * so a narrower or reworded ask still matches; a miss files work the builder declined, and a false hit costs
 * one card, so the thresholds lean to the card.
 */
export function overlappingNotNow(
  proposal: { readonly title: string; readonly body: string },
  earlier: readonly AnsweredNoCandidate[],
): AnsweredNoCandidate | null {
  const text = `${proposal.title}\n${proposal.body}`;
  const paths = pathsOf(text);
  return (
    earlier.find((e) => {
      const before = `${e.title}\n${e.body}`;
      if ([...pathsOf(before)].some((p) => paths.has(p))) return true;
      return (
        wordOverlap(proposal.title, e.title) >= SAME_WORK_TITLE ||
        wordOverlap(text, before) >= SAME_WORK_TEXT
      );
    }) ?? null
  );
}

/** The sentence a card gives for being raised: the earlier answer, with the builder's own words when they wrote some. */
export function notNowReason(earlier: AnsweredNoCandidate): string {
  const said =
    earlier.note === null || earlier.note.trim() === ''
      ? ''
      : ` and wrote "${clipText(earlier.note.trim(), 300)}"`;
  return `This lane's earlier proposal "${earlier.title}" (${earlier.id}) was answered Not Now${said}, and this asks for work that overlaps it`;
}
