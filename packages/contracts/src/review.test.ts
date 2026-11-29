import { describe, expect, it } from 'vitest';
import {
  DoorFrame,
  PutDoorKeyBody,
  ReviewSend,
  doorSigningInput,
  formatDoorHeader,
  parseDoorHeader,
} from './review';

const LABEL = 'abcdefgh234567abcdijklmnop';
const SESSION = 'qrstuvwx23456777';
const MAC = 'a'.repeat(64);

function send(notes: number, text = 'The button is too small.') {
  return {
    v: 1,
    sendId: 'send_0123456789',
    notes: Array.from({ length: notes }, () => ({ route: '/settings', pick: null, text })),
    sentAt: '2026-11-28T12:00:00.000Z',
  };
}

const frame = {
  v: 1,
  time: 1_764_331_200,
  method: 'GET',
  label: LABEL,
  epoch: 3,
  path: '/assets/app.js?x=1&y=2',
  generation: 2,
  session: SESSION,
};

describe('a review Send', () => {
  it('takes one to eight notes of 1 to 4,000 characters', () => {
    expect(ReviewSend.safeParse(send(8, 'x'.repeat(4_000))).success).toBe(true);
    expect(ReviewSend.safeParse(send(1, 'x'.repeat(4_001))).success).toBe(false);
    expect(ReviewSend.safeParse(send(9)).success).toBe(false);
  });
});

describe('an unknown v', () => {
  it('is refused in a Send, a control body and a door frame', () => {
    expect(ReviewSend.safeParse({ ...send(1), v: 2 }).success).toBe(false);
    const key = 'A'.repeat(43) + '=';
    expect(PutDoorKeyBody.safeParse({ v: 1, key }).success).toBe(true);
    expect(PutDoorKeyBody.safeParse({ v: 2, key }).success).toBe(false);
    expect(DoorFrame.safeParse(frame).success).toBe(true);
    expect(DoorFrame.safeParse({ ...frame, v: 2 }).success).toBe(false);
  });
});

describe('the door signature', () => {
  it('signs the frame fields in order, one per line, with the path as sent', () => {
    expect(doorSigningInput(DoorFrame.parse(frame))).toBe(
      `1\n1764331200\nGET\n${LABEL}\n3\n/assets/app.js?x=1&y=2\n2\n${SESSION}`,
    );
  });

  it('reads only v1,<digits>,<64 hex>', () => {
    expect(parseDoorHeader(formatDoorHeader(1_764_331_200, MAC))).toEqual({
      time: 1_764_331_200,
      mac: MAC,
    });
    for (const refused of [
      `v1,1764331200`,
      `v1,,${MAC}`,
      `v1,1764331200,${'g'.repeat(64)}`,
      `v1,1764331200,${'a'.repeat(63)}`,
      `v2,1764331200,${MAC}`,
      `1764331200,${MAC}`,
    ])
      expect(parseDoorHeader(refused)).toBeNull();
  });
});
