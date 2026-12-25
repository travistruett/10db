/** How long a code stays good. */
const GOOD_FOR_MS = 10 * 60_000;
/** The codes held at once; past it the oldest goes, and its caller is asked again. */
const MOST_CODES = 500;
const CODE_LENGTH = 16;
/** 32 of them, so a random byte picks each alike. No dash: a code that began with one would read as an option. */
const CODE_LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';

/** A call as a code is bound to it. */
export interface BoundCall {
  readonly method: string;
  readonly path: string;
  /** The query as sent, with its `?`; empty for none. */
  readonly query: string;
  /** The body's parsed JSON, or its text for an action that takes none. */
  readonly body: unknown;
}

interface Held {
  readonly call: string;
  readonly goes: string;
  readonly until: number;
}

/** A JSON value with its keys sorted at every level, so two spellings of one body are one body. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, inner]) => [key, sorted(inner)]),
  );
}

async function digest(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

const digestOfCall = ({ method, path, query, body }: BoundCall): Promise<string> =>
  digest([method, path, query, sorted(body)]);

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (byte) => CODE_LETTERS.charAt(byte % CODE_LETTERS.length)).join('');
}

/** The codes of the actions that ask first. In memory only: a restart forgets them and the agent asks again. */
export interface Confirmations {
  /** A code for the call, good once while `goes` stays the same. */
  ask(call: BoundCall, goes: readonly string[]): Promise<string>;
  /**
   * Whether the code lets the call run now. A code of this call is spent by the asking, whether or not `goes` is
   * still what it said; one of another call is left as it is.
   */
  spend(code: string, call: BoundCall, goes: readonly string[]): Promise<boolean>;
}

export function createConfirmations(now: () => Date): Confirmations {
  /** Oldest first. */
  const codes = new Map<string, Held>();
  return {
    async ask(call, goes) {
      const held = { call: await digestOfCall(call), goes: await digest(goes) };
      const at = now().getTime();
      for (const [code, { until }] of codes) if (until <= at) codes.delete(code);
      for (const code of codes.keys()) {
        if (codes.size < MOST_CODES) break;
        codes.delete(code);
      }
      const code = newCode();
      codes.set(code, { ...held, until: at + GOOD_FOR_MS });
      return code;
    },
    async spend(code, call, goes) {
      const [boundTo, said] = [await digestOfCall(call), await digest(goes)];
      // Nothing waits from here on, so of two calls with one code only the first finds it.
      const held = codes.get(code);
      if (held === undefined || held.call !== boundTo) return false;
      codes.delete(code);
      return held.until > now().getTime() && held.goes === said;
    },
  };
}
