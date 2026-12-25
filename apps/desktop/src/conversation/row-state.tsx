import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createListeners } from '../shell/listeners';

// What the builder did to a row (opened it, pressed Allow This) outlives the row: a windowed list
// unmounts rows that scroll away, and a row drawn again must not offer a second go-ahead. The list
// holds one store, keyed by row id.

/** Whether a row is open. */
export type RowOpen = 'closed' | 'open';

class RowStateStore {
  private readonly open = new Map<string, RowOpen>();
  private readonly allowed = new Set<string>();
  private readonly listeners = createListeners();

  readonly subscribe = this.listeners.subscribe;

  openOf(id: string): RowOpen | undefined {
    return this.open.get(id);
  }

  isAllowed(id: string): boolean {
    return this.allowed.has(id);
  }

  setOpen(id: string, value: RowOpen): void {
    this.open.set(id, value);
    this.listeners.notify();
  }

  allow(id: string): void {
    this.allowed.add(id);
    this.listeners.notify();
  }
}

const RowStateContext = createContext<RowStateStore | null>(null);

/** Holds the row state of every row drawn inside it. */
export function RowStateProvider({ children }: { readonly children: ReactNode }) {
  const [store] = useState(() => new RowStateStore());
  return <RowStateContext value={store}>{children}</RowStateContext>;
}

class RowStateMissingError extends Error {
  override readonly name = 'RowStateMissingError';
}

function useRowStore(): RowStateStore {
  const store = useContext(RowStateContext);
  if (store === null) throw new RowStateMissingError('a row is drawn outside a RowStateProvider');
  return store;
}

/** How far row `id` is open, starting at `initial`. */
export function useRowOpen(id: string, initial: RowOpen): [RowOpen, (next: RowOpen) => void] {
  const store = useRowStore();
  const kept = useSyncExternalStore(store.subscribe, () => store.openOf(id));
  return [
    kept ?? initial,
    (next) => {
      store.setOpen(id, next);
    },
  ];
}

/** Whether the builder has pressed Allow This on row `id`, and the press. */
export function useAllowed(id: string): [boolean, () => void] {
  const store = useRowStore();
  const kept = useSyncExternalStore(store.subscribe, () => store.isAllowed(id));
  return [
    kept,
    () => {
      store.allow(id);
    },
  ];
}

/** Opens row `id` from outside it, as find does for the run a match is inside. */
export function useOpenRow(): (id: string) => void {
  const store = useRowStore();
  return (id) => {
    store.setOpen(id, 'open');
  };
}
