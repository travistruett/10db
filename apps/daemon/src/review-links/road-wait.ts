/** What a road check does after an answer that was not ok. */
export const RoadWait = {
  /** Wait a probe gap and ask again. */
  GoOn: 'go_on',
  /** Stop: the tunnel gave no good answer in the road's wait. */
  Down: 'down',
  /** Stop: Cloudflare still answered the new tunnel's name with 522 for the fresh tunnel's whole wait. */
  NotReached: 'not_reached',
} as const;
export type RoadWait = (typeof RoadWait)[keyof typeof RoadWait];

/** How long a road check asks, a second apart, before it calls the tunnel down. */
export const ROAD_WAIT_MS = 20_000;
/**
 * Right after Connect, Cloudflare's edge answers the new tunnel's name with a fast 522 for up to about a
 * minute while `cloudflared` is registered and sees no request: a check that has seen only 522 waits this
 * long instead.
 */
export const FRESH_TUNNEL_WAIT_MS = 60_000;
export const FRESH_TUNNEL_STATUS = 522;

/** One road check's answers so far; `after` is called with each answer that was not ok. */
export interface RoadWatch {
  /** `status` is the answer's HTTP status, or null for no answer or a failed call; `now` is in ms. */
  after(status: number | null, now: number): RoadWait;
}

/** A watch over one road check that began at `started` (ms on the same clock as `after`'s `now`). */
export function createRoadWatch(started: number): RoadWatch {
  let onlyFresh = true;
  return {
    after(status, now) {
      if (status !== FRESH_TUNNEL_STATUS) onlyFresh = false;
      const waited = now - started;
      if (onlyFresh) return waited >= FRESH_TUNNEL_WAIT_MS ? RoadWait.NotReached : RoadWait.GoOn;
      return waited >= ROAD_WAIT_MS ? RoadWait.Down : RoadWait.GoOn;
    },
  };
}
