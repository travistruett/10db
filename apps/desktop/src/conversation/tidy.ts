import { useEffect, useState, useSyncExternalStore } from 'react';
import type { TidyAsk } from '../daemon/dictation-queries';
import { createListeners } from '../shell/listeners';
import type { Span } from './drafts';
import { readTidyUp } from './tidy-switch';

// The tidy-up of dictated words once they are in the draft: the request, the italics while it is out,
// and what is said afterwards. Any other change to the draft drops it.

/** How long the model's answer is waited for, a little over the daemon's own limit. */
const MODEL_LIMIT_MS = 12_500;
/** How long a send waits for the project's names to be spelled. */
const NAMES_LIMIT_MS = 1000;

export interface TidyNotice {
  readonly kind: 'tidied' | 'not_tidied';
  /** What Undo puts back; null when nothing changed. Names can be spelled though the model failed. */
  readonly heard: string | null;
}

export type TidyState =
  | { readonly phase: 'idle' }
  | {
      readonly phase: 'waiting' | 'done';
      /** The words where they are in the draft. */
      readonly span: Span;
      /** The draft's text before it came to hold them, which a screen may still be drawing. */
      readonly was: string;
      /** While waiting: drawn dim and italic, until the builder moves the caret. */
      readonly italics: boolean;
      /** While waiting: a send goes when the answer is in. */
      readonly sends: boolean;
      readonly notice: TidyNotice | null;
    };

/** Puts `to` where the span's words are, and answers where it now is. */
export type Swap = (span: Span, to: string) => Span;

export interface TidyRequest {
  readonly span: Span;
  readonly was: string;
  readonly ask: TidyAsk;
  readonly swap: Swap;
  /** A send pressed while recording: only the names are asked for, and this sends what stands. */
  readonly send?: (span: Span) => void;
}

const IDLE: TidyState = { phase: 'idle' };

/** One composer's tidy-up. */
class Tidy {
  private state: TidyState = IDLE;
  private request: AbortController | null = null;
  /** The draft text last drawn that holds the words. */
  private drawn: string | null = null;
  private readonly listeners = createListeners();

  readonly subscribe = this.listeners.subscribe;
  readonly snapshot = (): TidyState => this.state;

  readonly start = ({ span, was, ask, swap, send }: TidyRequest): void => {
    this.drop();
    this.drawn = null;
    const request = new AbortController();
    this.request = request;
    const sends = send !== undefined;
    const tidy = !sends && readTidyUp();
    const waiting = { phase: 'waiting', span, was, italics: true, sends, notice: null } as const;
    this.publish(waiting);
    const limit = window.setTimeout(
      () => {
        request.abort();
      },
      sends ? NAMES_LIMIT_MS : MODEL_LIMIT_MS,
    );
    void ask({ text: span.words, tidy }, request.signal)
      .catch(() => null)
      .then((answer) => {
        window.clearTimeout(limit);
        // Dropped meanwhile.
        if (this.request !== request) return;
        this.request = null;
        const to = (answer?.tidied ?? answer?.words ?? '').trim();
        const changed = to !== '' && to !== span.words;
        const after = changed ? swap(span, to) : span;
        if (send !== undefined) {
          this.publish(IDLE);
          send(after);
          return;
        }
        const failed = tidy && (answer === null || answer.tidied === null);
        const notice: TidyNotice | null =
          failed || changed
            ? { kind: failed ? 'not_tidied' : 'tidied', heard: changed ? span.words : null }
            : null;
        this.publish(
          notice === null
            ? IDLE
            : { ...waiting, phase: 'done', span: after, was: changed ? span.value : was, notice },
        );
      });
  };

  /** Gives up the request and what was said about the last one. */
  readonly drop = (): void => {
    const { request } = this;
    this.request = null;
    request?.abort();
    if (this.state.phase !== 'idle') this.publish(IDLE);
  };

  /** The builder moved the caret: the italics go so it shows, and the answer still lands. */
  readonly look = (): void => {
    if (this.state.phase === 'waiting' && this.state.italics)
      this.publish({ ...this.state, italics: false });
  };

  readonly undo = (swap: Swap): void => {
    const { state } = this;
    if (state.phase !== 'done' || state.notice === null || state.notice.heard === null) return;
    this.publish(IDLE);
    swap(state.span, state.notice.heard);
  };

  /** The draft as it is drawn now: one changed from elsewhere drops the tidy-up. */
  readonly draftIs = (text: string): void => {
    const { state } = this;
    if (state.phase === 'idle') return;
    if (text === state.span.value) this.drawn = text;
    else if (this.drawn === state.span.value || text !== state.was) this.drop();
  };

  private publish(state: TidyState): void {
    this.state = state;
    this.listeners.notify();
  }
}

/** The tidy-up for the composer whose draft holds `text`; leaving the screen drops it. */
export function useTidy(text: string) {
  const [tidy] = useState(() => new Tidy());
  const state = useSyncExternalStore(tidy.subscribe, tidy.snapshot);
  useEffect(() => {
    tidy.draftIs(text);
  }, [tidy, text]);
  useEffect(() => tidy.drop, [tidy]);
  const { start, drop, look, undo } = tidy;
  return { state, start, drop, look, undo };
}
