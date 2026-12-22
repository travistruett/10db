// What "the page is ready" means for a picture: nothing on it says it is busy, nothing in view animates
// forever, and, when the project names one, its ready selector is showing. The page is asked by one fixed
// script of 10db's own (`EVIDENCE_SCRIPT`), never by code the page or the project supplies; the rule over
// what it answers is pure.

/** Why a shot did not settle. */
export const SettleReason = {
  BusyMarker: 'busy marker',
  Animation: 'animation',
  ReadySelectorMissing: 'ready selector missing',
  StillChanging: 'still changing',
  AppError: 'app error',
  LoadingText: 'loading text',
  FailedCall: 'failed call',
} as const;
export type SettleReason = (typeof SettleReason)[keyof typeof SettleReason];

/** Whether the reason is the app itself showing an error or a loading state, so a later shot may do better. */
export function isAppNotReady(reason: string | null | undefined): boolean {
  return (
    reason === SettleReason.AppError ||
    reason === SettleReason.LoadingText ||
    reason === SettleReason.FailedCall
  );
}

/** Whether the page still says it is loading: it shows a busy marker or loading text. */
export function saysLoading(reason: SettleReason | null): boolean {
  return reason === SettleReason.BusyMarker || reason === SettleReason.LoadingText;
}

/**
 * What marks a page as still loading: `aria-busy`, a progress bar with no value, and the loaders and
 * skeletons the common component libraries draw (Mantine, MUI, Ant, Chakra, shadcn, Tailwind). Mantine
 * keeps a skeleton's root class around its loaded children, so only a visible one counts.
 */
export const BUSY_SELECTORS: readonly string[] = [
  '[aria-busy="true"]',
  '[role="progressbar"]:not([aria-valuenow])',
  '.mantine-Skeleton-root[data-visible]',
  '.mantine-Skeleton-visible',
  '.mantine-Loader-root',
  '.MuiSkeleton-root',
  '.MuiCircularProgress-indeterminate',
  '.MuiLinearProgress-indeterminate',
  '.ant-skeleton',
  '.ant-spin-spinning',
  '.chakra-skeleton',
  '.chakra-spinner',
  '[data-slot="skeleton"]',
  '.animate-pulse',
  '.animate-spin',
];

/** What the page's one fixed script answers. */
export interface PageEvidence {
  /** How many busy markers are showing. */
  readonly busyMarkers: number;
  /** How many animations that never end are running in view. */
  readonly infiniteAnimations: number;
  /** How many visible `role="alert"` elements carry text: the app saying something went wrong. */
  readonly alerts: number;
  /** How many leaf elements in view say only that the page is loading. */
  readonly loadingText: number;
  /** How many calls the app made during the load that failed and were not later answered. */
  readonly failedCalls: number;
  /** Whether the project's ready selector is showing; null when the project names none. */
  readonly readySelector: boolean | null;
}

/**
 * Why the page is not ready, or null when it is. A project's ready selector replaces the other checks:
 * it has said what ready looks like.
 */
export function pageNotReady(evidence: PageEvidence): SettleReason | null {
  if (evidence.readySelector !== null)
    return evidence.readySelector ? null : SettleReason.ReadySelectorMissing;
  if (evidence.alerts > 0) return SettleReason.AppError;
  if (evidence.failedCalls > 0) return SettleReason.FailedCall;
  if (evidence.busyMarkers > 0) return SettleReason.BusyMarker;
  if (evidence.loadingText > 0) return SettleReason.LoadingText;
  if (evidence.infiniteAnimations > 0) return SettleReason.Animation;
  return null;
}

/** What the page's calls say: the ones that failed, by method and path, until a later call to the same path answers. */
export interface FailedCallTracker {
  /** A fetch or XHR the page got an answer for. */
  answered(method: string, url: string, status: number): void;
  /** A fetch or XHR that never got one, with the browser's error text. */
  failed(method: string, url: string, errorText: string): void;
  count(): number;
}

/**
 * Failures that are not the app's: the page abandoning a call, or the pictures guard refusing one. The
 * guard aborts with `blockedbyclient`, which the browser reports as `net::ERR_BLOCKED_BY_CLIENT`.
 */
const NOT_THE_APPS_FAILURE = /ABORTED|BLOCKED_BY_CLIENT/;

/** The lowest status that says the server failed; a 401 or 404 is an answer a healthy page can get. */
const SERVER_ERROR = 500;

/** What names a call for its later answer: its method and path, never its query. */
export function callKey(method: string, url: string): string {
  try {
    return `${method} ${new URL(url).pathname}`;
  } catch {
    return `${method} ${url}`;
  }
}

/**
 * Counts only calls to the app itself (`ours`): analytics, an auth provider or any other origin the
 * guard refuses never make the app unready. A page that retried a call and got an answer is ready, so a
 * failure is forgotten by a later answer below a server error.
 */
export function failedCallTracker(ours: (url: string) => boolean): FailedCallTracker {
  const failing = new Set<string>();
  return {
    answered(method, url, status) {
      if (!ours(url)) return;
      if (status >= SERVER_ERROR) failing.add(callKey(method, url));
      else failing.delete(callKey(method, url));
    },
    failed(method, url, errorText) {
      if (ours(url) && !NOT_THE_APPS_FAILURE.test(errorText)) failing.add(callKey(method, url));
    },
    count: () => failing.size,
  };
}

/** What marks a leaf element as the page saying it is loading. */
const LOADING_TEXT = /^(loading|please wait)\b.{0,40}$/i;

/**
 * Runs in the page; answers `{ busy, infinite, alerts, loadingText }`. An expression, since the daemon is
 * typed without the DOM. Only the fixed selector list and pattern are interpolated.
 */
export const EVIDENCE_SCRIPT = `(() => {
  const showing = (el) => {
    const style = getComputedStyle(el);
    return el.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  let busy = 0;
  for (const el of document.querySelectorAll(${JSON.stringify(BUSY_SELECTORS.join(','))})) {
    if (showing(el)) busy += 1;
  }
  let infinite = 0;
  for (const animation of document.getAnimations()) {
    if (animation.playState !== 'running' || animation.effect === null) continue;
    if (animation.effect.getComputedTiming().iterations !== Infinity) continue;
    const target = animation.effect.target;
    if (target === null) continue;
    const box = target.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 &&
        box.top < innerHeight && box.left < innerWidth) infinite += 1;
  }
  const inView = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 &&
      box.top < innerHeight && box.left < innerWidth;
  };
  let alerts = 0;
  for (const el of document.querySelectorAll('[role="alert"]')) {
    if (showing(el) && (el.textContent || '').trim() !== '') alerts += 1;
  }
  let loadingText = 0;
  const loading = new RegExp(${JSON.stringify(LOADING_TEXT.source)}, 'i');
  for (const el of document.body === null ? [] : document.body.querySelectorAll('*')) {
    if (el.childElementCount !== 0 || !showing(el) || !inView(el)) continue;
    if (loading.test((el.textContent || '').trim())) loadingText += 1;
  }
  return { busy, infinite, alerts, loadingText };
})()`;
