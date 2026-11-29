import type {
  REVIEW_NOTE_TEXT_MAX,
  REVIEW_SEND_BYTES_MAX,
  REVIEW_SEND_NOTES_MAX,
  REVIEW_V,
  ReviewNoteStatus,
  ReviewPick,
} from '@10db/contracts';

// The shell's four calls to its own origin and what it reads of their answers. Types come from the
// contracts by `import type` only, so zod never ships to the reviewer's browser: the Worker validates, and
// the shell checks `v` and treats every value as text.

export const V: typeof REVIEW_V = 1;
export const NOTE_TEXT_MAX: typeof REVIEW_NOTE_TEXT_MAX = 4_000;
export const SEND_NOTES_MAX: typeof REVIEW_SEND_NOTES_MAX = 8;
const SEND_BYTES_MAX: typeof REVIEW_SEND_BYTES_MAX = 64 * 1024;

const STATUSES = {
  sent: true,
  received: true,
  deciding: true,
  working: true,
  done: true,
  declined: true,
  undelivered: true,
} satisfies Record<ReviewNoteStatus, true>;

const TICKET = /^[A-Za-z0-9_-]{16,128}$/;

export interface SentNote {
  id: string;
  text: string;
  status: ReviewNoteStatus | null;
  version: number | null;
  reply: string | null;
}

export interface ShellView {
  generation: number;
  builder: string;
  notes: SentNote[];
  ended: boolean;
}

/** A note being written or sent: its words, the route it is about and the element it was picked from. */
export interface DraftNote {
  text: string;
  route: string;
  pick: ReviewPick | null;
  /** The picker's id for the pick, so the page's badge can be dropped; null for words only. */
  pickId: string | null;
}

export interface PendingSend {
  sendId: string;
  notes: DraftNote[];
  sentAt: string;
}

/**
 * Every way a call ends. `reload` is an answer in a `v` this shell doesn't speak. `failed` never reached
 * the router or met a 5xx, so the same call may be tried again; `refused` is any other 4xx, final.
 */
export type Answer<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'password_required' }
  | { kind: 'wrong_password'; retryAfter: number }
  | { kind: 'ended' }
  | { kind: 'signed_out' }
  | { kind: 'over_limit' }
  | { kind: 'too_large' }
  | { kind: 'refused' }
  | { kind: 'reload' }
  | { kind: 'failed' };

type Refused = Exclude<Answer<never>, { kind: 'ok' }>;

function record(value: unknown): Map<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : null;
}

function isStatus(value: unknown): value is ReviewNoteStatus {
  return typeof value === 'string' && Object.hasOwn(STATUSES, value);
}

function statusOf(value: unknown): ReviewNoteStatus | null {
  return isStatus(value) ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function readNote(value: unknown): SentNote | null {
  const note = record(value);
  const id = text(note?.get('id'));
  const body = text(note?.get('text'));
  if (note === null || id === null || body === null) return null;
  return {
    id,
    text: body,
    status: statusOf(note.get('status')),
    version: count(note.get('version')),
    reply: text(note.get('reply')),
  };
}

function readState(state: Map<string, unknown> | null): ShellView | null {
  const generation = count(state?.get('generation'));
  const builder = text(record(state?.get('names'))?.get('builder'));
  const notes = state?.get('notes');
  if (state === null || generation === null || builder === null || !Array.isArray(notes))
    return null;
  const read = notes.map(readNote);
  if (read.some((note) => note === null)) return null;
  return {
    generation,
    builder,
    notes: read.filter((note) => note !== null),
    ended: state.get('ended') === true,
  };
}

function readTicket(value: unknown): string | null {
  const ticket = text(value);
  return ticket !== null && TICKET.test(ticket) ? ticket : null;
}

function refused(
  status: number,
  body: Map<string, unknown> | null,
  retryAfter: string | null,
): Refused {
  if (status === 409) return { kind: 'reload' };
  const otherwise: Refused = status >= 500 ? { kind: 'failed' } : { kind: 'refused' };
  if (body === null) return otherwise;
  if (body.get('v') !== V) return { kind: 'reload' };
  switch (body.get('error')) {
    case 'password_required':
      return { kind: 'password_required' };
    case 'wrong_password':
      return { kind: 'wrong_password', retryAfter: Math.max(1, Number(retryAfter) || 1) };
    case 'ended':
      return { kind: 'ended' };
    case 'signed_out':
      return { kind: 'signed_out' };
    case 'over_limit':
      return { kind: 'over_limit' };
    case 'too_large':
      return { kind: 'too_large' };
    default:
      return otherwise;
  }
}

async function call<T>(
  path: string,
  body: unknown,
  read: (answer: Map<string, unknown>) => T | null,
): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? null : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    return { kind: 'failed' };
  }
  const isJson = (response.headers.get('content-type') ?? '').startsWith('application/json');
  const answer = isJson ? record(await response.json().catch(() => null)) : null;
  if (!response.ok) return refused(response.status, answer, response.headers.get('retry-after'));
  if (answer === null) return { kind: 'failed' };
  if (answer.get('v') !== V) return { kind: 'reload' };
  const value = read(answer);
  return value === null ? { kind: 'reload' } : { kind: 'ok', value };
}

export function enter(
  secret: string,
  password: string | undefined,
): Promise<Answer<{ ticket: string; view: ShellView }>> {
  const body = password === undefined ? { v: V, secret } : { v: V, secret, password };
  return call('/__10db/enter', body, (answer) => {
    const ticket = readTicket(answer.get('ticket'));
    const view = readState(record(answer.get('state')));
    return ticket === null || view === null ? null : { ticket, view };
  });
}

export function state(): Promise<Answer<ShellView>> {
  return call('/__10db/state', undefined, readState);
}

export function ticket(): Promise<Answer<string>> {
  return call('/__10db/ticket', { v: V }, (answer) => readTicket(answer.get('ticket')));
}

/** The notes the router stored, in the order they were sent. */
export function send(pending: PendingSend): Promise<Answer<SentNote[]>> {
  const body = {
    v: V,
    sendId: pending.sendId,
    notes: pending.notes.map(({ route, pick, text }) => ({ route, pick, text })),
    sentAt: pending.sentAt,
  };
  // The router counts the request's bytes; a body it would refuse isn't sent.
  if (new TextEncoder().encode(JSON.stringify(body)).length > SEND_BYTES_MAX)
    return Promise.resolve({ kind: 'too_large' });
  return call('/__10db/notes', body, (answer) => {
    const stored = answer.get('notes');
    if (!Array.isArray(stored)) return null;
    const notes = stored.map((value, index): SentNote | null => {
      const note = record(value);
      const id = text(note?.get('id'));
      if (id === null) return null;
      return {
        id,
        text: pending.notes[index]?.text ?? '',
        status: statusOf(note?.get('status')),
        version: null,
        reply: null,
      };
    });
    return notes.some((note) => note === null) ? null : notes.filter((note) => note !== null);
  });
}

/** The asleep page's `postMessage`, `{ v, kind: 'asleep' }`. */
export function isAsleepMessage(data: unknown): boolean {
  const message = record(data);
  return message?.get('v') === V && message.get('kind') === 'asleep';
}
