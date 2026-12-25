import { clipText, ProposalKind } from '@10db/contracts';
import type { AnsweredNoCandidate } from '@10db/db';
import { ProposalChoice } from '../inbox';
import { wordOverlap } from './word-overlap';

/** The share of words two titles must have in common for one proposal to ask for the other's work again. */
const SAME_WORK_TITLE = 0.4;
/** The share two whole texts, title and body, must have in common. */
const SAME_WORK_TEXT = 0.3;

/** A slash-joined token, such as `~/Projects/agent-os` or `src/a/b.ts`. */
const SLASH_WORDS = /[\w.~-]*(?:\/[\w.~-]+)+/g;

/** A link's own slashes name no path: two texts that cite one page share no file. */
const URLS = /https?:\/\/\S+/g;

/** The paths a text names: slash-joined tokens deep, home-relative or with an extension, so "and/or" is not one. */
export function pathsOf(text: string): Set<string> {
  // A full stop that ends a sentence is not part of the path before it; `.` and `..` segments stay.
  const tokens = (text.replace(URLS, ' ').match(SLASH_WORDS) ?? []).map((t) =>
    t.replace(/(?<=[^./])\.+$/, ''),
  );
  return new Set(
    tokens.filter((t) => t.startsWith('~') || t.includes('.') || t.split('/').length > 2),
  );
}

/**
 * The earlier proposal of the same task, answered Not Now or rejected, that a new one asks for again: it names
 * a path the earlier one named, or its title or its whole text reads enough like the earlier one's. Words are
 * compared whatever kind either proposal is, so a narrower or reworded ask still matches. A reworded ask that
 * shares few words is the judge's to match (`findProposalRepeat`).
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

/** What a lane is told when its proposal asks for what the builder already turned down: the answer and the builder's own words. */
export function heldNote(earlier: AnsweredNoCandidate): string {
  const answer =
    earlier.kind === ProposalKind.NewTask ? `answered ${ProposalChoice.NotNow}` : 'rejected';
  const said =
    earlier.note === null || earlier.note.trim() === ''
      ? ''
      : ` and wrote "${clipText(earlier.note.trim(), 300)}"`;
  return `This asks for what this task's earlier proposal "${earlier.title}" (${earlier.id}) asked, which the builder ${answer}${said}. 10db raised no card. Don't propose it again, in other words or as another kind of proposal: carry on without it, and if the task can't meet its criteria without it, say so in your summary.`;
}
