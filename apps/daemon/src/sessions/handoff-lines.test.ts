import { describe, expect, it } from 'vitest';
import { handoffLines } from './handoff-lines';

// Ampsio's lines. Its merge step's briefing alone fills about a third of the window.
const AMPSIO = { handoffPct: 30, nudgePct: 40 };

describe('handoffLines', () => {
  it('uses the project lines for a session with no briefing', () => {
    expect(handoffLines(AMPSIO, null)).toEqual({ handoffAt: 30, nudgeAt: 40 });
  });

  it('gives a session whose briefing fills a third of the window a third more before it is nudged', () => {
    const baseline = 35;
    const { handoffAt, nudgeAt } = handoffLines(AMPSIO, baseline);
    expect(handoffAt - baseline).toBeGreaterThanOrEqual(33);
    expect(nudgeAt - baseline).toBeGreaterThanOrEqual(33);
    expect(nudgeAt).toBeGreaterThan(handoffAt);
  });

  it('keeps the hand-off clear of a full window when the briefing leaves little room', () => {
    const { handoffAt, nudgeAt } = handoffLines(AMPSIO, 75);
    expect(handoffAt).toBeGreaterThan(75);
    expect(handoffAt).toBeLessThanOrEqual(85);
    expect(nudgeAt).toBeLessThanOrEqual(92);
  });

  it('never moves a project line down, and keeps its distance between the two', () => {
    expect(handoffLines({ handoffPct: 60, nudgePct: 70 }, 10)).toEqual({
      handoffAt: 60,
      nudgeAt: 70,
    });
    expect(handoffLines({ handoffPct: 90, nudgePct: 95 }, 50)).toEqual({
      handoffAt: 90,
      nudgeAt: 95,
    });
  });
});
