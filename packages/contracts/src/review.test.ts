import { describe, expect, it } from 'vitest';
import {
  ConnectReviewRouterBody,
  DoorFrame,
  PutDoorKeyBody,
  ReviewNoteInput,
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

describe("a note's route", () => {
  it('is a path on the page itself', () => {
    const note = (route: string) =>
      ReviewNoteInput.safeParse({ route, pick: null, text: 'x' }).success;
    expect(note('/settings?tab=a#top')).toBe(true);
    for (const refused of ['//evil.example', '/\\evil', '/a b', '/a\nb', 'settings'])
      expect(note(refused)).toBe(false);
  });
});

describe('a router address', () => {
  it('is https, or http on a loopback host, with no userinfo, path, query or fragment', () => {
    const address = (text: string) =>
      ConnectReviewRouterBody.safeParse({ address: text, setupKey: 'k' }).success;
    for (const taken of [
      'https://control.10db.page',
      'https://control.10db.page/',
      'http://127.0.0.1:8787',
      'http://localhost:8787',
      'http://[::1]:8787',
    ])
      expect(address(taken)).toBe(true);
    for (const refused of [
      'http://control.10db.page',
      'ftp://control.10db.page',
      'https://user:pass@control.10db.page',
      'https://control.10db.page/installs',
      'https://control.10db.page?x=1',
      'https://control.10db.page#x',
    ])
      expect(address(refused)).toBe(false);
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
