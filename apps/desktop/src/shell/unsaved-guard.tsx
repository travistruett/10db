import { Button, Group, Modal } from '@mantine/core';
import { useBlocker } from '@tanstack/react-router';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { DirtyReporters } from './dirty-reporters';

/** What a view with edits in progress tells the frame, and how anything that would discard them asks first. */
export interface UnsavedGuard {
  /** Says whether the view under `token` holds edits that leaving would lose, and what to call them. */
  readonly setDirty: (token: object, dirty: boolean, label?: string) => void;
  /** The names of the views holding unsaved edits right now, for a button that must not go past them. */
  readonly unsavedLabels: () => readonly string[];
  /** For `useSyncExternalStore`: the unsaved names, and a way to hear when they change. */
  readonly watchUnsaved: {
    readonly subscribe: (listener: () => void) => () => void;
    readonly current: () => readonly string[];
  };
  /** Runs `proceed` at once when nothing is unsaved; otherwise asks the builder first. */
  readonly attempt: (proceed: () => void) => void;
  /** Forgets every unsaved report, for a caller whose builder has already answered Discard. */
  readonly clear: () => void;
}

const NONE: readonly string[] = [];

const NO_GUARD: UnsavedGuard = {
  setDirty: () => undefined,
  unsavedLabels: () => [],
  watchUnsaved: { subscribe: () => () => undefined, current: () => NONE },
  attempt: (proceed) => {
    proceed();
  },
  clear: () => undefined,
};

const UnsavedGuardContext = createContext<UnsavedGuard>(NO_GUARD);

/** The frame's guard; outside a frame there is nothing to ask, so every attempt goes ahead. */
export function useUnsavedGuard(): UnsavedGuard {
  return useContext(UnsavedGuardContext);
}

/** The names of the views with unsaved edits, redrawn as they change. */
export function useUnsavedLabels(): readonly string[] {
  const { watchUnsaved } = useUnsavedGuard();
  return useSyncExternalStore(watchUnsaved.subscribe, watchUnsaved.current);
}

/**
 * Reports a view's unsaved edits to the frame for as long as it is mounted. The returned function reports
 * at once, for a view that must be accurate in the same event as its own save.
 */
export function useUnsavedReporter(label?: string): (dirty: boolean) => void {
  const { setDirty } = useUnsavedGuard();
  const [token] = useState(() => ({}));
  useEffect(
    () => () => {
      setDirty(token, false);
    },
    [setDirty, token],
  );
  return (dirty) => {
    setDirty(token, dirty, label);
  };
}

/** Reports a view's unsaved edits to the frame for as long as it is mounted. */
export function useReportUnsaved(dirty: boolean, label?: string): void {
  const { setDirty } = useUnsavedGuard();
  const [token] = useState(() => ({}));
  useEffect(() => {
    setDirty(token, dirty, label);
    return () => {
      setDirty(token, false);
    };
  }, [dirty, label, setDirty, token]);
}

/**
 * Holds the one question "discard your changes?" for everything that would unmount a dirty view: a
 * route change (a rail item, a link, back) is blocked until it is answered, and `attempt` asks for
 * changes that stay on the same route (another card, another project).
 */
export function UnsavedGuardProvider({ children }: { readonly children: ReactNode }) {
  const [dirty] = useState(() => new DirtyReporters());
  // What waits on the answer: a route change held by the router, or a callback from `attempt`.
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [guard] = useState<UnsavedGuard>(() => ({
    setDirty: (token, next, label) => {
      dirty.set(token, next, label);
    },
    unsavedLabels: () => dirty.labels(),
    watchUnsaved: { subscribe: dirty.subscribe, current: dirty.current },
    attempt: (proceed) => {
      if (dirty.any()) setPending(() => proceed);
      else proceed();
    },
    clear: () => {
      dirty.clear();
    },
  }));

  const blocker = useBlocker({
    shouldBlockFn: () => dirty.any(),
    enableBeforeUnload: false,
    withResolver: true,
  });
  const asking = pending !== null || blocker.status === 'blocked';

  const keep = (): void => {
    setPending(null);
    if (blocker.status === 'blocked') blocker.reset();
  };
  const discard = (): void => {
    dirty.clear();
    if (blocker.status === 'blocked') blocker.proceed();
    pending?.();
    setPending(null);
  };

  return (
    <UnsavedGuardContext value={guard}>
      {children}
      <Modal opened={asking} onClose={keep} title="Discard Your Changes?" centered size="sm">
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={discard}>
            Discard
          </Button>
          <Button data-autofocus onClick={keep}>
            Keep Editing
          </Button>
        </Group>
      </Modal>
    </UnsavedGuardContext>
  );
}
