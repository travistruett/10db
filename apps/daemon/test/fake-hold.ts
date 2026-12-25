import { HoldKind } from '../src/verify';

export const HELD_SINCE = new Date('2026-11-14T00:49:40.000Z');

/**
 * A hold the test opens and closes, as the load guard and an update's drain do: it starts open.
 * `asked` lists every wait on it, and `parked` those still waiting.
 */
export function fakeHold() {
  let holding = false;
  const waiting = new Set<() => void>();
  const asked: (AbortSignal | undefined)[] = [];
  return {
    asked,
    parked: () => waiting.size,
    begin: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      for (const open of [...waiting]) open();
    },
    hold: {
      holding: () => holding,
      reason: () => (holding ? { kind: HoldKind.Overload, since: HELD_SINCE } : null),
      untilClear: (signal?: AbortSignal) => {
        asked.push(signal);
        if (!holding) return Promise.resolve(true);
        return new Promise<boolean>((resolve) => {
          const open = (): void => {
            waiting.delete(open);
            resolve(true);
          };
          waiting.add(open);
          signal?.addEventListener('abort', () => {
            waiting.delete(open);
            resolve(false);
          });
        });
      },
    },
  };
}
