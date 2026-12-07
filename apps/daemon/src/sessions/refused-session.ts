import { createChannel } from './channel';
import type { SessionEvent, SessionHandle } from './types';

/** A session that ends at once with `message`, before the agent is spawned. */
export function refusedSession(message: string): SessionHandle {
  const events = createChannel<SessionEvent>();
  events.push({ type: 'ended', reason: 'error', message });
  events.end();
  return {
    events,
    send: () => undefined,
    interrupt: () => Promise.resolve(null),
    stop: () => Promise.resolve(),
    setModel: () => Promise.resolve(),
  };
}
