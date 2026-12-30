import type { PagePick, ReviewNoteDto } from '@10db/contracts';
import { mentionText, valueOffset } from './mention-text';

/** A pick from a page's Preview waiting in its draft (Pick on Page spec §4), with its crop. */
export interface DraftPick {
  readonly pick: PagePick;
  readonly crop: File | null;
}

/**
 * A reviewer's note waiting in a page's draft, with the reviewer's name for its fence and its crop when
 * 10db took one. The note is the reviewer's words: untrusted, and drawn as plain text.
 */
export interface DraftReviewNote {
  readonly note: ReviewNoteDto;
  readonly reviewer: string;
  readonly crop: File | null;
}

/** What the builder has typed, mentioned and pasted into a conversation's composer and not sent yet. */
export interface Draft {
  readonly text: string;
  /** The paths the text's `@` mentions name. */
  readonly mentions: readonly string[];
  readonly pictures: readonly File[];
  /** Picks from the page's Preview; only a Workbench page's draft holds any. */
  readonly picks?: readonly DraftPick[];
  /** A reviewer's notes from a Feedback card; only a Workbench page's draft holds any. */
  readonly reviewNotes?: readonly DraftReviewNote[];
}

export const EMPTY_DRAFT: Draft = { text: '', mentions: [], pictures: [] };

/**
 * A change to a draft: the new draft, or how to make it from the draft as it stands when the change
 * lands, for a change that finishes after the screen may have moved on (a send that fails late).
 */
export type DraftChange = Draft | ((now: Draft) => Draft);

export function applyDraftChange(now: Draft, change: DraftChange): Draft {
  return typeof change === 'function' ? change(now) : change;
}

/** Whether the draft holds anything the builder typed or pasted: words or a picture. */
export function hasTyped(draft: Draft): boolean {
  return draft.text.trim() !== '' || draft.pictures.length > 0;
}

/** Whether the draft holds anything to send: words, a picture, a pick or a reviewer's note. */
export function hasContent(draft: Draft): boolean {
  return hasTyped(draft) || (draft.picks?.length ?? 0) > 0 || (draft.reviewNotes?.length ?? 0) > 0;
}

/**
 * What the input holds once the send of `sent` succeeds: nothing when it is just that text, and
 * otherwise the text with the sent part taken off the end, where Plan's late outcome puts a
 * failed text restored during the send. An input edited into something else stays as it stands.
 */
export function withoutSent(typed: string, sent: string): string {
  const text = typed.trim();
  if (text === sent) return '';
  const tail = `\n\n${sent}`;
  return text.endsWith(tail) ? text.slice(0, -tail.length) : typed;
}

/** What the composer holds once `sent` has gone: whatever was added to it since. */
export function afterSend(now: Draft, sent: Draft): Draft {
  const text = withoutSent(now.text, sent.text.trim());
  const pictures = now.pictures.filter((picture) => !sent.pictures.includes(picture));
  const sentPicks = new Set((sent.picks ?? []).map((p) => p.pick.id));
  const picks = (now.picks ?? []).filter((p) => !sentPicks.has(p.pick.id));
  const sentNotes = new Set((sent.reviewNotes ?? []).map((n) => n.note.id));
  const reviewNotes = (now.reviewNotes ?? []).filter((n) => !sentNotes.has(n.note.id));
  if (text.trim() === '' && pictures.length === 0 && picks.length === 0 && reviewNotes.length === 0)
    return EMPTY_DRAFT;
  return {
    text,
    mentions: mentionText(text).mentions,
    pictures,
    ...(picks.length === 0 ? {} : { picks }),
    ...(reviewNotes.length === 0 ? {} : { reviewNotes }),
  };
}

/**
 * What the composer holds once the send of `sent` fails: its words and pictures back where they were,
 * ahead of whatever was typed or added while the send was on its way, since the input emptied as Send
 * was pressed.
 */
export function afterFailedSend(now: Draft, sent: Draft): Draft {
  const typed = now.text.trim();
  const words = sent.text.trim();
  const text =
    words === ''
      ? now.text
      : typed === '' || typed === words
        ? sent.text
        : `${sent.text.trimEnd()}\n\n${now.text}`;
  const pictures = [
    ...sent.pictures,
    ...now.pictures.filter((picture) => !sent.pictures.includes(picture)),
  ];
  const sentPicks = sent.picks ?? [];
  const sentIds = new Set(sentPicks.map((p) => p.pick.id));
  const picks = [...sentPicks, ...(now.picks ?? []).filter((p) => !sentIds.has(p.pick.id))];
  const sentNotes = sent.reviewNotes ?? [];
  const sentNoteIds = new Set(sentNotes.map((n) => n.note.id));
  const reviewNotes = [
    ...sentNotes,
    ...(now.reviewNotes ?? []).filter((n) => !sentNoteIds.has(n.note.id)),
  ];
  return {
    text,
    mentions: mentionText(text).mentions,
    pictures,
    ...(picks.length === 0 ? {} : { picks }),
    ...(reviewNotes.length === 0 ? {} : { reviewNotes }),
  };
}

/** What a word can't touch on its left or its right without a space between. */
const NEEDS_SPACE_AFTER = /[^\s([{]$/u;
const NEEDS_SPACE_BEFORE = /^[\p{L}\p{N}([{@⦃⟦]/u;

/**
 * The input's value with spoken `words` over the selection, or at the end without one, spaced where two
 * words would touch. `selection` and `caret` (just past the words) are positions in the shown text.
 */
export function withWords(
  value: string,
  words: string,
  selection: readonly [number, number] | null,
): { readonly value: string; readonly start: number; readonly caret: number } {
  const from = selection === null ? value.length : valueOffset(value, selection[0]);
  const to = selection === null ? value.length : Math.max(from, valueOffset(value, selection[1]));
  const before = value.slice(0, from);
  const after = value.slice(to);
  const said = words.trim();
  const added = `${NEEDS_SPACE_AFTER.test(before) ? ' ' : ''}${said}`;
  return {
    value: `${before}${added}${NEEDS_SPACE_BEFORE.test(after) ? ' ' : ''}${after}`,
    start: from + added.length - said.length,
    caret: mentionText(before).text.length + added.length,
  };
}

/**
 * The shown text on either side of where `words` go, as `withWords` puts them, for drawing them there
 * before the draft takes them.
 */
export function aroundWords(
  value: string,
  words: string,
  selection: readonly [number, number] | null,
): { readonly before: string; readonly words: string; readonly after: string } {
  const said = words.trim();
  if (said === '') {
    const at = selection === null ? value.length : valueOffset(value, selection[0]);
    return {
      before: mentionText(value.slice(0, at)).text,
      words: '',
      after: mentionText(value.slice(at)).text,
    };
  }
  const next = withWords(value, said, selection);
  const shown = mentionText(next.value).text;
  return {
    before: shown.slice(0, next.caret - said.length),
    words: said,
    after: shown.slice(next.caret),
  };
}

/** Spoken words where they are in a draft's value. They hold no mention, so they show as they are stored. */
export interface Span {
  /** The draft's text holding them. */
  readonly value: string;
  readonly start: number;
  readonly words: string;
}

/** The shown text on either side of a span, and the span's words. */
export function aroundSpan({ value, start, words }: Span) {
  return {
    before: mentionText(value.slice(0, start)).text,
    words,
    after: mentionText(value.slice(start + words.length)).text,
  };
}

export function replaceSpan({ value, start, words }: Span, to: string): Span {
  return {
    value: `${value.slice(0, start)}${to}${value.slice(start + words.length)}`,
    start,
    words: to,
  };
}

/**
 * Where a caret at `at` in the shown text goes as a span's words become `to`: at the words' end it stays
 * at their end, and elsewhere it stays by the text around them.
 */
export function caretAfterReplace(span: Span, to: string, at: number): number {
  const from = aroundSpan(span).before.length;
  const end = from + span.words.length;
  if (at === end) return from + to.length;
  if (at > end) return at + to.length - span.words.length;
  return at <= from ? at : Math.min(at, from + to.length);
}
