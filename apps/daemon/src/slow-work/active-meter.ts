import { callSite } from './call-site';
import type { WorkKind, WorkMeter } from './meter';

/**
 * The daemon's meter. It is process-wide because the work it times is set up in a hundred places (every
 * timer, every subscriber), none of which should carry a meter through its arguments; with none installed
 * work runs unmeasured, as it does in a test.
 */
let active: WorkMeter | null = null;

/** Starts timing work through `meter`; the returned function stops, unless another meter took over. */
export function installWorkMeter(meter: WorkMeter): () => void {
  active = meter;
  return () => {
    if (active === meter) active = null;
  };
}

/** Runs `run` under the installed meter, if any. */
export function measureWork<T>(kind: WorkKind, unit: string | (() => string), run: () => T): T {
  return active === null ? run() : active.measure(kind, unit, run);
}

/**
 * The items of `source`, each timed from its arrival until the loop over it asks for the next, as the
 * work of that loop's body. `unit` names the item's work, or is null for an item whose body awaits:
 * that wait would be counted, so it is left untimed.
 */
export async function* meteredItems<T>(
  kind: WorkKind,
  source: AsyncIterable<T>,
  unit: (item: T) => string | null,
): AsyncGenerator<T> {
  for await (const item of source) {
    const name = unit(item);
    const end = name === null || active === null ? null : active.begin(kind, name);
    try {
      yield item;
    } finally {
      end?.();
    }
  }
}

/**
 * `callback` timed as a unit of work each time it is called, named by what set it: the code that called
 * the function calling this (a clock's `setTimeout`, a bus's `subscribe`), and the code above that.
 */
export function meteredCallback<A extends readonly unknown[], R>(
  kind: WorkKind,
  callback: (...args: A) => R,
): (...args: A) => R {
  const unit = callSite(2, 2);
  return (...args) => measureWork(kind, unit, () => callback(...args));
}
