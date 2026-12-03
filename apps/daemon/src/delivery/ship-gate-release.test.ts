import { describe, expect, it } from 'vitest';
import type { BatchId, ProjectId } from '@10db/contracts';
import { createShipGateReleases } from './ship-gate-release';

const batch = (id: string, projectId: string) => ({
  id: id as BatchId,
  projectId: projectId as ProjectId,
});

/** A wait that only the signal ends, as a clock pause with no time passing is. */
const untilAborted =
  () =>
  (signal: AbortSignal): Promise<boolean> =>
    new Promise((resolve) => {
      signal.addEventListener(
        'abort',
        () => {
          resolve(false);
        },
        { once: true },
      );
    });

describe('a held ship gate that Run Gate Again releases', () => {
  it('ends the wait of the project’s held ships only, and counts them', async () => {
    const releases = createShipGateReleases();
    const mine = releases.hold(batch('b1', 'p1'), new AbortController().signal, untilAborted());
    const other = releases.hold(batch('b2', 'p2'), new AbortController().signal, untilAborted());

    expect(releases.release('p1' as ProjectId)).toBe(1);
    await expect(mine).resolves.toBe(true);
    expect(releases.release('p1' as ProjectId)).toBe(0);

    expect(releases.release('p2' as ProjectId)).toBe(1);
    await expect(other).resolves.toBe(true);
  });

  it('does not release a ship that was stopped or cancelled into a run', async () => {
    const releases = createShipGateReleases();
    const stop = new AbortController();
    const held = releases.hold(batch('b1', 'p1'), stop.signal, untilAborted());

    stop.abort();
    releases.release('p1' as ProjectId);

    await expect(held).resolves.toBe(false);
  });

  it('keeps the wait’s own answer when nothing released it', async () => {
    const releases = createShipGateReleases();

    await expect(
      releases.hold(batch('b1', 'p1'), new AbortController().signal, () => Promise.resolve(true)),
    ).resolves.toBe(true);
    expect(releases.release('p1' as ProjectId)).toBe(0);
  });
});
