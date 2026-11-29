import { REVIEW_V, type ReviewLabel } from '@10db/contracts';

// What a control call on the install object answers: a status and a body already encoded as JSON (null
// for 204), which crosses the RPC as text.

/**
 * A signed `hello` for the Worker to send before it answers a check (`door-request.ts` says why). It
 * names no install: the Worker sends it to the one its control token proved.
 */
export interface HelloAsk {
  doorKey: string;
  link: { label: ReviewLabel; epoch: number; generation: number } | null;
}

export interface ControlAnswer {
  status: number;
  json: string | null;
  /** Set only on a check whose install has a door key. */
  hello: HelloAsk | null;
}

export function answer(status: number, body: object | null): ControlAnswer {
  return { status, json: body === null ? null : JSON.stringify(body), hello: null };
}

export const NO_CONTENT = answer(204, null);
export const NOT_FOUND = answer(404, { v: REVIEW_V, error: 'not_found' });

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}
