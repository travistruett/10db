import { createChannel } from './channel';
import type { SessionEvent, SessionHandle } from './types';

/** A session that ends at once with its one `ended` event. */
export function endedSession(ended: Extract<SessionEvent, { type: 'ended' }>): SessionHandle {
  const events = createChannel<SessionEvent>();
  events.push(ended);
  events.end();
  return {
    events,
    send: () => undefined,
    interrupt: () => Promise.resolve(null),
    stop: () => Promise.resolve(),
    setModel: () => Promise.resolve(),
  };
}

/** A session that ends at once with `message`, before the agent is spawned. */
export function refusedSession(message: string): SessionHandle {
  return endedSession({ type: 'ended', reason: 'error', message });
}
