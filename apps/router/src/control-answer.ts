import { REVIEW_V } from '@10db/contracts';

// What a control call on the install object answers: a status and a body already encoded as JSON (null
// for 204), which crosses the RPC as text.

export interface ControlAnswer {
  status: number;
  json: string | null;
}

export function answer(status: number, body: object | null): ControlAnswer {
  return { status, json: body === null ? null : JSON.stringify(body) };
}

export const NO_CONTENT = answer(204, null);
export const NOT_FOUND = answer(404, { v: REVIEW_V, error: 'not_found' });

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}
