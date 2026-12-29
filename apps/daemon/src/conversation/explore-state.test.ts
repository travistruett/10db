import { ConversationState, SteerMode } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  ExploreEffect,
  reduceExplore,
  type ExploreEvent,
  type ExploreFacts,
  type ExploreOutcome,
} from './explore-state';

const S = ConversationState;
const E = ExploreEffect;

/** A turn that writes the hand-off note, with `over` for what a row changes. */
const writing = (over: Partial<ExploreFacts> = {}): ExploreFacts => ({
  queued: 0,
  providerSessionId: true,
  restartedWhilePaused: false,
  steer: SteerMode.Inject,
  resuming: false,
  handoff: true,
  ...over,
});

const timeout: ExploreEvent = { type: 'handoff_timeout' };
const failed: ExploreEvent = { type: 'ended', how: 'error' };
const ran = [E.StorePartial, E.OnTurnEnded] as const;

describe('a turn that writes the hand-off note', () => {
  it.each<[string, ConversationState, ExploreEvent, Partial<ExploreFacts>, ExploreOutcome]>([
    [
      'takes no message sent meanwhile',
      S.Running,
      { type: 'builder_message' },
      { queued: 1 },
      { next: S.Running, effects: [] },
    ],
    [
      'takes none while it waits on a card',
      S.WaitingCard,
      { type: 'builder_message' },
      { queued: 1 },
      { next: S.WaitingCard, effects: [] },
    ],
    [
      'closes its session once written',
      S.Running,
      { type: 'turn_complete' },
      {},
      { next: S.IdleCold, effects: [E.OnTurnEnded, E.Close, E.FreshNext] },
    ],
    [
      'sends what waited to the fresh session, never the old one',
      S.Running,
      { type: 'turn_complete' },
      { queued: 2 },
      { next: S.IdleCold, effects: [E.OnTurnEnded, E.Close, E.FreshNext, E.RunQueue] },
    ],
    [
      'goes on to a fresh session when it errors',
      S.Running,
      failed,
      { queued: 1 },
      { next: S.IdleCold, effects: [...ran, E.FreshNext, E.RunQueue] },
    ],
    [
      'goes on to a fresh session when its session ends unasked',
      S.WaitingCard,
      { type: 'ended', how: 'unasked' },
      {},
      { next: S.IdleCold, effects: [E.WithdrawCard, ...ran, E.FreshNext] },
    ],
    [
      'goes on to a fresh session when it never starts',
      S.Starting,
      failed,
      {},
      { next: S.IdleCold, effects: [E.FreshNext] },
    ],
    [
      'tries the digest first when the resume fails',
      S.Starting,
      failed,
      { resuming: true },
      { next: S.Starting, effects: [E.StartFreshFromDigest] },
    ],
    [
      'keeps its request through an account pause',
      S.Running,
      { type: 'ended', how: 'paused' },
      {},
      { next: S.PausedAccount, effects: [...ran, E.PausedNotice] },
    ],
    [
      'is given up at its deadline while starting',
      S.Starting,
      timeout,
      {},
      { next: S.IdleCold, effects: [E.CancelStart, E.FreshNext] },
    ],
    [
      'is given up at its deadline while running',
      S.Running,
      timeout,
      { queued: 1 },
      { next: S.IdleCold, effects: [E.StopHandle, ...ran, E.FreshNext, E.RunQueue] },
    ],
    [
      'is given up at its deadline on a card',
      S.WaitingCard,
      timeout,
      {},
      { next: S.IdleCold, effects: [E.WithdrawCard, E.StopHandle, ...ran, E.FreshNext] },
    ],
    [
      'ignores a deadline that comes late',
      S.IdleWarm,
      timeout,
      {},
      { next: S.IdleWarm, effects: [] },
    ],
    ['leaves a sealed chat sealed', S.Sealed, timeout, {}, { next: S.Sealed, effects: [] }],
  ])('%s', (_name, state, event, facts, expected) => {
    expect(reduceExplore(state, event, writing(facts))).toEqual(expected);
  });
});
