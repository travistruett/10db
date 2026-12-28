/** What a road check does after an answer that was not ok. */
export const RoadWait = {
  /** Wait a probe gap and ask again. */
  GoOn: 'go_on',
  /** Stop: the tunnel gave no good answer in the road's wait. */
  Down: 'down',
  /** Stop: Cloudflare still answered the new tunnel's name with 522 for the whole wait a fresh tunnel gets. */
  NotReached: 'not_reached',
} as const;
export type RoadWait = (typeof RoadWait)[keyof typeof RoadWait];

/** How long a road check asks, a second apart, before it calls the tunnel down. */
export const ROAD_WAIT_MS = 20_000;
/**
 * Right after Connect, Cloudflare's edge can answer the new tunnel's name with a fast 522 while `cloudflared` is
 * registered and sees no request. Cloudflare gives a new DNS name up to five minutes to spread, and until then the
 * `*` record's empty address answers. A check that has seen only 522 waits that out, with some room.
 */
export const FRESH_TUNNEL_WAIT_MS = 330_000;
/** The same wait for the window's own Test, which holds a request open: it stops sooner and can be pressed again. */
export const PRESSED_TEST_WAIT_MS = 60_000;
export const FRESH_TUNNEL_STATUS = 522;

/** One road check's answers so far; `after` is called with each answer that was not ok. */
export interface RoadWatch {
  /** `status` is the answer's HTTP status, or null for no answer or a failed call; `now` is in ms. */
  after(status: number | null, now: number): RoadWait;
}

/** A watch over one road check that began at `started` (ms on the same clock as `after`'s `now`). */
export function createRoadWatch(started: number, freshWaitMs = FRESH_TUNNEL_WAIT_MS): RoadWatch {
  let onlyFresh = true;
  return {
    after(status, now) {
      if (status !== FRESH_TUNNEL_STATUS) onlyFresh = false;
      const waited = now - started;
      if (onlyFresh) return waited >= freshWaitMs ? RoadWait.NotReached : RoadWait.GoOn;
      return waited >= ROAD_WAIT_MS ? RoadWait.Down : RoadWait.GoOn;
    },
  };
}
