import { describe, expect, it } from 'vitest';
import { createDrain, holdBoth } from '../self-update';
import { HoldKind, type Hold } from '../verify';
import { startHoldFor } from './hold-wait';

/** A hold that is on, as the load guard is while the Mac is overloaded. */
const overloaded: Hold = {
  holding: () => true,
  untilClear: () => Promise.resolve(true),
  reason: () => ({ kind: HoldKind.Overload, since: new Date(0) }),
};

describe('the hold a lane starts behind', () => {
  it("lets a pass's lane start on an overloaded Mac and holds it for the update drain only", () => {
    const drain = createDrain();
    const start = holdBoth([overloaded, drain]);
    const watched = startHoldFor({ hold: start, drainHold: drain }, { watched: true });
    const ordinary = startHoldFor({ hold: start, drainHold: drain }, { watched: false });
    expect(ordinary?.holding()).toBe(true);
    expect(watched?.holding()).toBe(false);
    drain.begin(new Date(0));
    expect(watched?.holding()).toBe(true);
  });
});
