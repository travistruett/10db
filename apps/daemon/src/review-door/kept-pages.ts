import type { IncomingMessage } from 'node:http';
import type { OpenAnswer } from './forward';

// A development server makes a page the first time it is asked for, which can take longer than the router waits for
// an answer. The door then shows a page that asks again, and keeps the request it already sent: the next ask for the
// same page, by the same reviewer, takes that request's answer instead of starting the work over.

/** How long a kept request waits for the next ask; the page that asks again does so after a second. */
const KEPT_MS = 15_000;

/** One request on its way to a shared app. */
export interface SentRequest {
  /** The app's answer, its body still unread; null when none came. */
  readonly head: Promise<IncomingMessage | null>;
  /** When it was sent, ms on the process's own clock. */
  readonly sentAt: number;
  /** Ends it, answered or not. */
  destroy(): void;
}

interface Kept {
  readonly sent: SentRequest;
  readonly answer: OpenAnswer;
  readonly release: () => void;
  readonly timer: NodeJS.Timeout;
}

export class KeptPages {
  readonly #kept = new Map<string, Kept>();
  readonly #answers: Set<OpenAnswer>;

  /** `answers` is every answer in flight: a kept request is one, so a link that leaves the table ends it. */
  constructor(answers: Set<OpenAnswer>) {
    this.#answers = answers;
  }

  /** Keeps `sent` for the next ask under `key`. `release` gives back its place among the link's answers. */
  keep(
    key: string,
    sent: SentRequest,
    place: Pick<OpenAnswer, 'link' | 'generation'>,
    release: () => void,
  ): void {
    this.#end(key);
    const answer: OpenAnswer = {
      ...place,
      end: () => {
        this.#end(key);
        return Promise.resolve();
      },
    };
    const timer = setTimeout(() => {
      this.#end(key);
    }, KEPT_MS);
    this.#kept.set(key, { sent, answer, release, timer });
    this.#answers.add(answer);
  }

  /** The request kept under `key`, now the caller's; null when none is. */
  take(key: string): SentRequest | null {
    return this.#drop(key)?.sent ?? null;
  }

  #drop(key: string): Kept | null {
    const kept = this.#kept.get(key);
    if (kept === undefined) return null;
    this.#kept.delete(key);
    clearTimeout(kept.timer);
    this.#answers.delete(kept.answer);
    kept.release();
    return kept;
  }

  #end(key: string): void {
    this.#drop(key)?.sent.destroy();
  }
}
