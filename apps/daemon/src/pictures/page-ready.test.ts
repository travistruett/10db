import { describe, expect, it } from 'vitest';
import { pageNotReady, SettleReason, type PageEvidence } from './page-ready';

// The rule that says whether a page may be shot yet: busy markers and animations that never end block it, and
// a project's ready selector, once set, is the only thing that counts.

const idle: PageEvidence = { busyMarkers: 0, infiniteAnimations: 0, readySelector: null };

describe('whether a page is ready to be shot', () => {
  it.each<[string, PageEvidence, SettleReason | null]>([
    ['nothing busy, nothing animating', idle, null],
    ['a busy marker showing', { ...idle, busyMarkers: 1 }, SettleReason.BusyMarker],
    [
      'an animation that never ends in view',
      { ...idle, infiniteAnimations: 2 },
      SettleReason.Animation,
    ],
    [
      'a busy marker outranks an animation',
      { busyMarkers: 1, infiniteAnimations: 1, readySelector: null },
      SettleReason.BusyMarker,
    ],
    [
      'a ready selector showing replaces both checks',
      { busyMarkers: 3, infiniteAnimations: 3, readySelector: true },
      null,
    ],
    [
      'a ready selector not showing blocks an idle page',
      { ...idle, readySelector: false },
      SettleReason.ReadySelectorMissing,
    ],
  ])('%s', (_name, evidence, reason) => {
    expect(pageNotReady(evidence)).toBe(reason);
  });
});
