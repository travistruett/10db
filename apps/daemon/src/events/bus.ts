import type { DaemonEvent } from '@10db/contracts';
import { meteredCallback, WorkKind } from '../slow-work';

export interface EventBus {
  publish(events: readonly DaemonEvent[]): void;
  subscribe(listener: (event: DaemonEvent) => void): () => void;
}

/** Delivers each event to every listener; a throwing listener is reported and does not stop the rest. */
export function createEventBus(
  onListenerError: (error: unknown) => void = () => undefined,
): EventBus {
  const listeners = new Set<(event: DaemonEvent) => void>();
  return {
    publish(events) {
      for (const event of events) {
        for (const listener of listeners) {
          try {
            listener(event);
          } catch (error) {
            onListenerError(error);
          }
        }
      }
    },
    subscribe(listener) {
      // Timed as a unit of work, and named by the code that subscribed, since a listener is an inline function.
      const timed = meteredCallback(WorkKind.Subscriber, listener);
      listeners.add(timed);
      return () => {
        listeners.delete(timed);
      };
    },
  };
}
