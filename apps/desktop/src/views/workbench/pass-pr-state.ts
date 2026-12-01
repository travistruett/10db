import {
  PassNoticeKind,
  PassState,
  type PassId,
  type PassPullRequestPreviewDto,
  type PassViewDto,
} from '@10db/contracts';
import { useSyncExternalStore } from 'react';

// One Open PR request per pass, shared by every control that shows the pass's pull request (the
// actions bar and the committed page's steps), so they never disagree, and kept from the click until
// the daemon's work shows: the pull request, the review's hold, or a push that failed.

/** The header notice that says the review before the first pull request found something. */
export const PR_HELD_NOTICE = 'pr-held';

/** How long a request with no outcome is believed; a daemon that lost it says nothing more. */
const REQUEST_STALE_MS = 20 * 60_000;

export interface PrRequest {
  /** When the daemon took it, in epoch milliseconds. */
  readonly at: number;
  /** The daemon reviews the pushed pages before it opens the pull request. */
  readonly reviews: boolean;
  /** The pull request, when the daemon already had one. */
  readonly url: string | null;
}

const requests = new Map<PassId, PrRequest>();
const listeners = new Set<() => void>();

/** Records what Open PR's answer said, for every control of the pass. */
export function notePrRequest(passId: PassId, request: PrRequest): void {
  requests.set(passId, request);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePrRequest(passId: PassId): PrRequest | null {
  return useSyncExternalStore(subscribe, () => requests.get(passId) ?? null);
}

/** Where the pass's pull request stands, as its controls draw it. */
export const PrPhase = {
  /** Nothing to open: no page committed, or the daemon says why not. */
  None: 'none',
  /** Open PR is offered. */
  Ready: 'ready',
  /** Open PR was taken: the daemon pushes and reviews before it opens. */
  Reviewing: 'reviewing',
  /** Open PR was taken: the daemon pushes and opens. */
  Opening: 'opening',
  /** The review found things; Open PR again opens it anyway. */
  Held: 'held',
  /** The pull request is open. */
  Open: 'open',
} as const;
export type PrPhase = (typeof PrPhase)[keyof typeof PrPhase];

export interface PrState {
  readonly phase: PrPhase;
  readonly url: string | null;
  readonly draft: boolean | null;
  /** When the running request began, for its elapsed time; null with none running. */
  readonly since: number | null;
}

/** Whether a notice came after the request, so it answers it. */
const after = (at: string, request: PrRequest): boolean => Date.parse(at) >= request.at - 1_000;

export function prState(
  view: PassViewDto,
  preview: PassPullRequestPreviewDto | undefined,
  request: PrRequest | null,
  now: number,
): PrState {
  const url = view.pullRequest?.url ?? request?.url ?? preview?.existing?.url ?? null;
  const draft = view.pullRequest?.draft ?? preview?.existing?.draft ?? null;
  if (url !== null) return { phase: PrPhase.Open, url, draft, since: null };
  const held = view.notices.find((notice) => notice.id === PR_HELD_NOTICE);
  const failed = view.notices.find((notice) => notice.kind === PassNoticeKind.PrNotOpened);
  const live =
    request !== null &&
    now - request.at < REQUEST_STALE_MS &&
    !(held !== undefined && after(held.at, request)) &&
    !(failed !== undefined && after(failed.at, request));
  if (live)
    return {
      phase: request.reviews ? PrPhase.Reviewing : PrPhase.Opening,
      url: null,
      draft: null,
      since: request.at,
    };
  const offered = view.pass.state === PassState.Open && preview?.offered === true;
  if (!offered) return { phase: PrPhase.None, url: null, draft: null, since: null };
  return {
    phase: held === undefined ? PrPhase.Ready : PrPhase.Held,
    url: null,
    draft: null,
    since: null,
  };
}
