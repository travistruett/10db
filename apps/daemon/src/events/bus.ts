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
  // Keyed by the function subscribed: subscribing the same one twice is one listener, not two.
  const listeners = new Map<(event: DaemonEvent) => void, (event: DaemonEvent) => void>();
  return {
    publish(events) {
      for (const event of events) {
        for (const listener of listeners.values()) {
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
      if (!listeners.has(listener)) {
        listeners.set(listener, meteredCallback(WorkKind.Subscriber, listener));
      }
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
