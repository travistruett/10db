import { useQueries } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Draft, DraftChange } from '../../conversation/drafts';
import { readReviewNotes, reviewLinkKeys } from '../../daemon/review-link-queries';
import { useDaemon } from '../../daemon/provider';
import { withoutClosedReviewNotes } from './pick-message';

/**
 * Keeps a page's chips honest: a note that was sent from another window, dismissed or made a task is
 * closed on the daemon, so its chip leaves the draft when `review_link.changed` brings the link's notes
 * again. A link whose notes are not read yet drops nothing; `checking` says a held link's notes are
 * being read, so Send waits and a note closed elsewhere can't be sent.
 */
export function useClosedNotesDropped(
  draft: Draft,
  onDraft: (change: DraftChange) => void,
): { readonly checking: boolean } {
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
    const open = new Set(read.data.filter((n) => !n.closed).map((n) => n.id));
    for (const entry of held)
      if (entry.note.linkId === id && !open.has(entry.note.id)) closed.add(entry.note.id);
  });
  const signature = [...closed].sort().join(',');
  useEffect(() => {
    if (signature === '') return;
    const gone = new Set(signature.split(','));
    onDraft((now) => withoutClosedReviewNotes(now, gone));
  }, [signature, onDraft]);
  // A read that failed doesn't hold Send: nothing would ever release it.
  return {
    checking: reads.some((read) => read.isFetching || (read.data === undefined && !read.isError)),
  };
}
