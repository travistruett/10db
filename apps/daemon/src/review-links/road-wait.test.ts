import { describe, expect, it } from 'vitest';
import { PRESSED_TEST_WAIT_MS, RoadWait, createRoadWatch } from './road-wait';

describe('the road wait', () => {
  it('waits out the five minutes a new tunnel name may answer only 522, and twenty seconds otherwise', () => {
    const fresh = createRoadWatch(0);
    expect(fresh.after(522, 20_000)).toBe(RoadWait.GoOn);
    expect(fresh.after(522, 300_000)).toBe(RoadWait.GoOn);
    expect(fresh.after(522, 330_000)).toBe(RoadWait.NotReached);

    const pressed = createRoadWatch(0, PRESSED_TEST_WAIT_MS);
    expect(pressed.after(522, 59_000)).toBe(RoadWait.GoOn);
    expect(pressed.after(522, 60_000)).toBe(RoadWait.NotReached);

    const down = createRoadWatch(0);
    expect(down.after(522, 5_000)).toBe(RoadWait.GoOn);
    expect(down.after(530, 10_000)).toBe(RoadWait.GoOn);
    expect(down.after(522, 20_000)).toBe(RoadWait.Down);

    const silent = createRoadWatch(1_000);
    expect(silent.after(null, 21_000)).toBe(RoadWait.Down);
  });
});
