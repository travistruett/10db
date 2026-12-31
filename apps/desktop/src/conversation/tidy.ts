import { useEffect, useState, useSyncExternalStore } from 'react';
import type { TidyAsk } from '../daemon/dictation-queries';
import { createListeners } from '../shell/listeners';
import type { Span } from './drafts';
import { readTidyUp } from './tidy-switch';

// The tidy-up of dictated words once they are in the draft: the request, and the italics while it is
// out. Any other change to the draft drops it.

/** How long the model's answer is waited for, a little over the daemon's own limit. */
export const MODEL_LIMIT_MS = 12_500;
/** How long a send waits for the project's names to be spelled. */
const NAMES_LIMIT_MS = 1000;

export type TidyState =
  | { readonly phase: 'idle' }
  | {
      /** `failed`: the model gave no version of the words, which is said until the draft changes. */
      readonly phase: 'waiting' | 'failed';
      /** The words where they are in the draft. */
      readonly span: Span;
      /** The draft's text before it came to hold them, which a screen may still be drawing. */
      readonly was: string;
      /** While waiting: drawn dim and italic, until the builder moves the caret. */
      readonly italics: boolean;
      /** While waiting: a send goes when the answer is in. */
      readonly sends: boolean;
      /** Whether the model was asked, which can take seconds; the names alone take none. */
      readonly model: boolean;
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
    const waiting = { phase: 'waiting', span, was, italics: true, sends, model: tidy } as const;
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
        this.publish(
          failed
            ? { ...waiting, phase: 'failed', span: after, was: changed ? span.value : was }
            : IDLE,
        );
      });
  };

  /** Gives up the request, or stops saying that the last one failed. */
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
  const { start, drop, look } = tidy;
  return { state, start, drop, look };
}
