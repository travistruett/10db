import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import {
  DOOR_FRAME_HEADERS,
  DOOR_HEADER,
  DOOR_SKEW_SECONDS,
  DoorFrame,
  REVIEW_V,
  doorSigningInput,
  parseDoorHeader,
} from '@10db/contracts';

/** Why a request's signature was refused: logged, never sent. */
export const SignatureRefusal = {
  Unsigned: 'unsigned',
  Malformed: 'malformed',
  Stale: 'stale',
  WrongMac: 'wrong_mac',
} as const;
export type SignatureRefusal = (typeof SignatureRefusal)[keyof typeof SignatureRefusal];

export type SignatureCheck =
  | { ok: true; frame: DoorFrame }
  | { ok: false; reason: SignatureRefusal };

const NUMBER = /^[0-9]{1,12}$/;

/** One header's value, or null when it is missing or sent more than once. */
function single(headers: IncomingHttpHeaders, name: string): string | null {
  const value = headers[name];
  return typeof value === 'string' ? value : null;
}

/**
 * Checks `X-10db-Door` against the frame rebuilt from the request itself (its method and target) and
 * the four frame headers the Worker sets beside it. `now` is the door's clock, in unix seconds.
 */
export function checkSignature(input: {
  method: string | undefined;
  target: string | undefined;
  headers: IncomingHttpHeaders;
  key: Buffer;
  now: number;
}): SignatureCheck {
  const header = single(input.headers, DOOR_HEADER);
  if (header === null) return { ok: false, reason: SignatureRefusal.Unsigned };
  const signed = parseDoorHeader(header);
  if (signed === null) return { ok: false, reason: SignatureRefusal.Malformed };
  if (Math.abs(input.now - signed.time) > DOOR_SKEW_SECONDS)
    return { ok: false, reason: SignatureRefusal.Stale };
  const epoch = single(input.headers, DOOR_FRAME_HEADERS.epoch) ?? '';
  const generation = single(input.headers, DOOR_FRAME_HEADERS.generation) ?? '';
  if (!NUMBER.test(epoch) || !NUMBER.test(generation))
    return { ok: false, reason: SignatureRefusal.Malformed };
  const frame = DoorFrame.safeParse({
    v: REVIEW_V,
    time: signed.time,
    method: input.method,
    label: single(input.headers, DOOR_FRAME_HEADERS.label),
    epoch: Number(epoch),
    path: input.target,
    generation: Number(generation),
    session: single(input.headers, DOOR_FRAME_HEADERS.session),
  });
  if (!frame.success) return { ok: false, reason: SignatureRefusal.Malformed };
  const expected = createHmac('sha256', input.key).update(doorSigningInput(frame.data)).digest();
  const given = Buffer.from(signed.mac, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: SignatureRefusal.WrongMac };
  return { ok: true, frame: frame.data };
}
