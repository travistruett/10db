import { useQueries } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Draft, DraftChange } from '../../conversation/drafts';
import { readReviewNotes, reviewLinkKeys } from '../../daemon/review-link-queries';
import { useDaemon } from '../../daemon/provider';
import { withoutClosedReviewNotes } from './pick-message';

/** The ids of the notes `draft` holds that `link`'s notes, as read, no longer list as open. */
function closedIn(
  draft: Draft,
  link: string,
  notes: readonly { readonly id: string; readonly closed: boolean }[],
): string[] {
  const open = new Set(notes.filter((n) => !n.closed).map((n) => n.id));
  return (draft.reviewNotes ?? [])
    .filter((entry) => entry.note.linkId === link && !open.has(entry.note.id))
    .map((entry) => entry.note.id);
}

/**
 * Keeps a page's chips honest: a note that was sent from another window, dismissed or made a task is
 * closed on the daemon, so its chip leaves the draft when `review_link.changed` brings the link's notes
 * again. A link whose notes are not read yet drops nothing; `checking` says a held link's notes have
 * never been read, so Send waits for the first answer. Once they are read, Send stays on while they are
 * read again (any change to a link reads them again, at any moment, and a Send turned off for it would
 * lose an Enter pressed just then). The daemon checks open ids again in the write that posts the message.
 */
export function useClosedNotesDropped(
  draft: Draft,
  onDraft: (change: DraftChange) => void,
): {
  readonly checking: boolean;
} {
  const { client } = useDaemon();
  const held = draft.reviewNotes ?? [];
  const linkIds = [...new Set(held.map((n) => n.note.linkId))];
  const reads = useQueries({
    queries: linkIds.map((id) => ({
      queryKey: reviewLinkKeys.notes(id),
      staleTime: 0,
      queryFn: () => readReviewNotes(client, id),
    })),
  });
  const closed = new Set<string>();
  reads.forEach((read, i) => {
    const id = linkIds[i];
    if (read.data === undefined || id === undefined) return;
    for (const noteId of closedIn(draft, id, read.data)) closed.add(noteId);
  });
  const signature = [...closed].sort().join(',');
  useEffect(() => {
    if (signature === '') return;
    const gone = new Set(signature.split(','));
    onDraft((now) => withoutClosedReviewNotes(now, gone));
  }, [signature, onDraft]);
  // A read that failed doesn't hold Send: nothing would ever release it.
  return {
    checking: reads.some((read) => read.data === undefined && !read.isError),
  };
}
