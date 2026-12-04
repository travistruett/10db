import { mintId, type WorkstreamId } from '@10db/contracts';
import { listEventsAfter } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { HoldKind } from '../verify';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { createQueueWaits } from './queue-waits';

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

describe('a run under way that is held', () => {
  it('says the overload, then the update, from when it first waited, and is cleared when the hold ends', async () => {
    engine = await createTestEngine({});
    const waits = createQueueWaits({ state: engine.state, clock: engine.clock });
    const id = mintId('Workstream') as WorkstreamId;
    const first = engine.clock.now().toISOString();

    waits.held(id, { kind: HoldKind.Overload, since: new Date('2026-11-14T00:49:40.000Z') });
    expect(waits.get(id)).toMatchObject({ kind: 'machine', since: first });

    // The update starts to drain while the lane waits: another hold, the same wait.
    engine.clock.advance(9 * 60_000);
    waits.held(id, { kind: HoldKind.Update, since: engine.clock.now() });
    expect(waits.get(id)).toMatchObject({ kind: 'update', since: first });
    waits.flush();

    waits.endHeld(id);
    expect(waits.get(id)).toBeUndefined();
    waits.flush();
    const sent = listEventsAfter(engine.store.db, 0, 1000)
      .filter((event) => event.type === 'workstream.wait_changed' && event.entityId === id)
      .map((event) => event.data['wait']);
    expect(sent).toMatchObject([{ kind: 'update', since: first }, null]);
  });
});
