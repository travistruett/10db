import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { createListeners } from '../../shell/listeners';
import { readStored } from '../../shell/read-stored';

/** Remembered ids stop growing here; the oldest fall off. */
const KEEP = 500;

/** Ids this window keeps in `localStorage` under `key`, read once and then held. */
export function rememberedIds<S extends z.ZodType>(key: string, id: S) {
  type Id = z.output<S>;
  const Stored = z.array(id);
  const listeners = createListeners();
  let held: ReadonlySet<Id> | null = null;
  const read = (): ReadonlySet<Id> =>
    (held ??= new Set(readStored(() => localStorage, key, Stored, [])));
  return {
    has: (one: Id): boolean => read().has(one),
    /** Remembers the id as the newest, or forgets it. */
    set: (one: Id, remember: boolean): void => {
      const rest = [...read()].filter((other) => other !== one);
      held = new Set(remember ? [...rest, one].slice(-KEEP) : rest);
      try {
        localStorage.setItem(key, JSON.stringify([...held]));
      } catch {
        // A window that can't store keeps the choice for as long as it is open.
      }
      listeners.notify();
    },
    useIds: (): ReadonlySet<Id> => useSyncExternalStore(listeners.subscribe, read),
  };
}
