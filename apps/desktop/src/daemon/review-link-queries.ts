import {
  CreateReviewLinkAnswer,
  ReviewLinkDto,
  ReviewLinkUrlDto,
  ReviewNoteDto,
  ShareCheckDto,
  type CreateReviewLinkBody,
  type ReviewLinkId,
  type ReviewNotesSentBody,
  type ReviewNoteId,
  type TaskId,
  type TaskScreenId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson, type DaemonClient } from './client';
import { useDaemon } from './provider';

const LinkList = z.array(ReviewLinkDto);
const NoteList = z.array(ReviewNoteDto);

/** Prefix of everything about review links; `review_link.changed` invalidates by it. */
export const reviewLinkKeys = {
  all: ['review-links'] as const,
  list: ['review-links', 'list'] as const,
  /** Where a query with no link to read sits; it is never enabled. */
  none: ['review-links-none'] as const,
  one: (id: ReviewLinkId) => ['review-links', 'one', id] as const,
  share: (taskId: TaskId) => ['review-links', 'share', taskId] as const,
  url: (id: ReviewLinkId) => ['review-links', 'url', id] as const,
  notes: (id: ReviewLinkId) => ['review-links', 'notes', id] as const,
};

/** Every link the builder's clients can see, newest first as the daemon lists them. */
export function useReviewLinks() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: reviewLinkKeys.list,
    queryFn: async () => readJson(await client['review-links'].$get(), LinkList),
  });
}

/** One link; null reads nothing. */
export function useReviewLink(id: ReviewLinkId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: id === null ? reviewLinkKeys.none : reviewLinkKeys.one(id),
    enabled: id !== null,
    queryFn: async () =>
      id === null
        ? null
        : readJson(await client['review-links'][':id'].$get({ param: { id } }), ReviewLinkDto),
  });
}

/** What Share would refuse for the page now, and its link that is still building. Read afresh at each open. */
export function useShareCheck(taskId: TaskId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: reviewLinkKeys.share(taskId),
    gcTime: 0,
    queryFn: async () =>
      readJson(await client['review-share'].$get({ query: { taskId } }), ShareCheckDto),
  });
}

/** Reads a link's address. It is never kept: the caller copies or shows it and lets go. */
export async function readLinkUrl(client: DaemonClient, id: ReviewLinkId): Promise<string> {
  const answer = await readJson(
    await client['review-links'][':id'].url.$get({ param: { id } }),
    ReviewLinkUrlDto,
  );
  return answer.url;
}

/** The address while `enabled`, read again at each change and dropped with the dialog (`gcTime: 0`). */
export function useReviewLinkUrl(id: ReviewLinkId | null, enabled: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: id === null ? reviewLinkKeys.none : reviewLinkKeys.url(id),
    enabled: id !== null && enabled,
    gcTime: 0,
    retry: false,
    queryFn: async () => (id === null ? null : readLinkUrl(client, id)),
  });
}

function useAfter() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: reviewLinkKeys.all });
}

/** Make Link. The address in its answer is never read: the dialog reads it from the route once the link is Ready. */
export function useCreateReviewLink() {
  const { client } = useDaemon();
  const after = useAfter();
  return useMutation({
    meta: { quiet: true },
    // The answer holds the address, so the cache lets go of it at once.
    gcTime: 0,
    mutationFn: async (body: CreateReviewLinkBody) =>
      readJson(await client['review-links'].$post({ json: body }), CreateReviewLinkAnswer),
    onSettled: () => {
      void after();
    },
  });
}

/** One action on one link: New Link, End Sessions, Extend, or Revoke. */
export const LinkAction = {
  NewLink: 'new-link',
  EndSessions: 'end-sessions',
  Extend: 'extend',
  Revoke: 'revoke',
} as const;
export type LinkAction = (typeof LinkAction)[keyof typeof LinkAction];

export function useLinkAction() {
  const { client } = useDaemon();
  const after = useAfter();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async ({
      id,
      action,
    }: {
      readonly id: ReviewLinkId;
      readonly action: LinkAction;
    }) => {
      const param = { param: { id } };
      const link = client['review-links'][':id'];
      switch (action) {
        case LinkAction.NewLink:
          return readJson(await link['new-link'].$post(param), ReviewLinkDto);
        case LinkAction.EndSessions:
          return readJson(await link['end-sessions'].$post(param), ReviewLinkDto);
        case LinkAction.Extend:
          return readJson(await link.extend.$post(param), ReviewLinkDto);
        case LinkAction.Revoke:
          return readJson(await link.$delete(param), ReviewLinkDto);
      }
    },
    onSettled: () => {
      void after();
    },
  });
}

/** Stop in the dialog, which is Revoke of the link that is building. */
export function useRevokeLink() {
  const { client } = useDaemon();
  const after = useAfter();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (id: ReviewLinkId) =>
      readJson(await client['review-links'][':id'].$delete({ param: { id } }), ReviewLinkDto),
    onSettled: () => {
      void after();
    },
  });
}

/** End All: every link that hasn't ended. */
export function useRevokeAll() {
  const { client } = useDaemon();
  const after = useAfter();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () => readJson(await client['review-links']['revoke-all'].$post(), LinkList),
    onSettled: () => {
      void after();
    },
  });
}

/** A link's notes, oldest first as the daemon lists them: open and closed. */
export async function readReviewNotes(
  client: DaemonClient,
  id: ReviewLinkId,
): Promise<ReviewNoteDto[]> {
  return readJson(await client['review-links'][':id'].notes.$get({ param: { id } }), NoteList);
}

/** A card's notes while `enabled`; `review_link.changed` reads them again. */
export function useReviewNotes(id: ReviewLinkId | null, enabled = true) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: id === null ? reviewLinkKeys.all : reviewLinkKeys.notes(id),
    enabled: id !== null && enabled,
    staleTime: 0,
    queryFn: async () => (id === null ? [] : readReviewNotes(client, id)),
  });
}

/** 10db's picture of a note's element, as the file a draft carries; null when it can't be read. */
export async function readCropFile(
  client: DaemonClient,
  note: ReviewNoteDto,
): Promise<File | null> {
  if (note.crop !== 'taken' || note.cropScreenId === null) return null;
  const screenId: TaskScreenId = note.cropScreenId;
  const res: Response = await client.screens[':screenId'].$get({ param: { screenId } });
  if (!res.ok) return null;
  return new File([await res.blob()], `note-${note.id}.png`, { type: 'image/png' });
}

/**
 * The builder sent these notes to the page's agent: tells the daemon, which closes them and the card when
 * none is left. A failure is tried once more and then left; the card stays for Dismiss.
 */
export function useNotesSent(): (
  notes: readonly { readonly linkId: ReviewLinkId; readonly id: ReviewNoteId }[],
) => Promise<boolean> {
  const { client } = useDaemon();
  return async (notes) => {
    const byLink = new Map<ReviewLinkId, ReviewNoteId[]>();
    for (const { linkId, id } of notes) byLink.set(linkId, [...(byLink.get(linkId) ?? []), id]);
    let told = true;
    for (const [id, noteIds] of byLink) {
      let done = false;
      for (let attempt = 0; attempt < 2 && !done; attempt += 1) {
        try {
          await readJson(
            // `init.headers` would replace the client's, token included, so only the body is set.
            await client['review-links'][':id'].notes.sent.$post(
              { param: { id } },
              { init: { body: JSON.stringify({ noteIds } satisfies ReviewNotesSentBody) } },
            ),
            ReviewLinkDto,
          );
          done = true;
        } catch {
          // Tried once more; after that the card stays open for Dismiss.
        }
      }
      if (!done) told = false;
    }
    return told;
  };
}
