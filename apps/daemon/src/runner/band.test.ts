import { describe, expect, it } from 'vitest';
import { BAND_ARMS, HandoffArm } from '@10db/contracts';
import {
  BandAction,
  BandLine,
  bandLine,
  bandLines,
  BandState,
  bandStep,
  restoredBand,
  type BandEvent,
  type BandLines,
  type BandStep,
} from './band';

const CONTROL = BAND_ARMS[HandoffArm.Control];

const lines = (soft: number, firm: number, stop: number): BandLines => ({ soft, firm, stop });

const step = (next: BandState, action: BandAction): BandStep => ({ next, action });

const STATES = Object.values(BandState);

/** The states an event moves or answers; every other state stays as it is, with nothing to do. */
type Changes = Partial<Record<BandState, BandStep>>;

const to = (states: readonly BandState[], next: BandState, action: BandAction): Changes =>
  Object.fromEntries(states.map((state) => [state, step(next, action)]));

const refusedIn = (states: readonly BandState[]): Changes =>
  Object.fromEntries(states.map((state) => [state, step(state, BandAction.RefuseKeep)]));

const reading = (line: BandLine): BandEvent => ({ kind: 'reading', line });

const OPEN_STATES = STATES.filter((state) => state !== BandState.HandingOff);

describe('bandLines', () => {
  it.each([
    ['no briefing baseline', null, lines(300_000, 380_000, 400_000)],
    ['a baseline well under the soft line', 100_000, lines(300_000, 380_000, 400_000)],
    ['a baseline pushing soft past firm', 340_000, lines(390_000, 390_000, 400_000)],
    ['a baseline pushing every line past stop', 360_000, lines(410_000, 410_000, 410_000)],
  ])('places the lines with %s', (_name, baselineTokens, expected) => {
    expect(bandLines(CONTROL, baselineTokens)).toEqual(expected);
  });
});

describe('bandLine', () => {
  it.each([
    [299_999, BandLine.Below],
    [300_000, BandLine.Soft],
    [379_999, BandLine.Soft],
    [380_000, BandLine.Firm],
    [399_999, BandLine.Firm],
    [400_000, BandLine.Stop],
  ])('reads %i tokens as %s', (totalTokens, expected) => {
    expect(bandLine(CONTROL, totalTokens)).toBe(expected);
  });
});

describe('bandStep', () => {
  const rows: [string, BandEvent, Changes][] = [
    ['a reading under soft', reading(BandLine.Below), {}],
    [
      'a reading past soft',
      reading(BandLine.Soft),
      to([BandState.Below], BandState.Banded, BandAction.None),
    ],
    [
      'a reading past firm',
      reading(BandLine.Firm),
      to(
        [BandState.Below, BandState.Banded, BandState.Asked],
        BandState.Firm,
        BandAction.FirmNudge,
      ),
    ],
    [
      'a reading past stop',
      reading(BandLine.Stop),
      to(
        [BandState.Below, BandState.Banded, BandState.Asked, BandState.Firm, BandState.Kept],
        BandState.Stopping,
        BandAction.StopNudge,
      ),
    ],
    [
      'a checkpoint',
      { kind: 'checkpoint' },
      to([BandState.Banded], BandState.Asked, BandAction.SoftNudge),
    ],
    [
      'a turn ending',
      { kind: 'turn_end' },
      to([BandState.Asked], BandState.Firm, BandAction.FirmNudge),
    ],
    [
      'a first keep',
      { kind: 'keep', keptBefore: false },
      {
        ...refusedIn(OPEN_STATES),
        ...to([BandState.Firm], BandState.Kept, BandAction.Keep),
      },
    ],
    ['a second keep', { kind: 'keep', keptBefore: true }, refusedIn(OPEN_STATES)],
    [
      'a written handoff',
      { kind: 'write_handoff' },
      to(OPEN_STATES, BandState.HandingOff, BandAction.None),
    ],
    [
      'an account handoff',
      { kind: 'account' },
      to(OPEN_STATES, BandState.HandingOff, BandAction.None),
    ],
  ];

  it.each(rows)('answers %s in every state', (_name, event, changes) => {
    for (const state of STATES) {
      expect
        .soft(bandStep(state, event), state)
        .toEqual(changes[state] ?? step(state, BandAction.None));
    }
  });
});

describe('restoredBand', () => {
  it.each([
    [BandLine.Stop, true, step(BandState.Stopping, BandAction.StopNudge)],
    [BandLine.Firm, true, step(BandState.Kept, BandAction.None)],
    [BandLine.Firm, false, step(BandState.Firm, BandAction.FirmNudge)],
    [BandLine.Soft, false, step(BandState.Banded, BandAction.None)],
    [BandLine.Below, false, step(BandState.Below, BandAction.None)],
  ])('restores a reading at %s with kept %s', (line, kept, expected) => {
    expect(restoredBand(line, kept)).toEqual(expected);
  });
});
