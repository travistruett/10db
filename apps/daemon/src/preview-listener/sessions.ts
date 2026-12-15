import { randomBytes } from 'node:crypto';
import { TicketScope, type DeviceId, type ProjectId } from '@10db/contracts';
import type { Clock } from '../clock';
import type { SocketRegistry } from '../devices';
import { Listener } from '../listeners';

/** Who a preview session is for: the project's app it shows, and the device that asked for it. */
export interface PreviewOwner {
  readonly projectId: ProjectId;
  /** The paired device that opened it; null when the host's own window did, which no revoke ends. */
  readonly deviceId: DeviceId | null;
}

export interface PreviewTicketInput extends PreviewOwner {
  /** Where the browser lands once the session is open: a path with one leading slash. */
  readonly route: string;
}

export interface PreviewTicket {
  readonly ticket: string;
  readonly expiresAt: string;
}

export interface PreviewSession extends PreviewOwner {
  readonly sessionId: string;
}

export interface PreviewSessions {
  /** 24 random bytes, base64url, good for 30 seconds and one `enter`. */
  issue(input: PreviewTicketInput): PreviewTicket;
  /** What a ticket would open, without spending it; null when unknown, spent or late. */
  peek(ticket: string): PreviewTicketInput | null;
  /**
   * Spends the ticket and opens a session: null when it is unknown, spent or late. The ticket is gone on any
   * lookup, so a refused presentation still burns it.
   */
  enter(ticket: string): { readonly session: PreviewSession; readonly route: string } | null;
  /** The session a cookie value names, renewed by this use; null when none, ended or idle too long. */
  find(sessionId: string | undefined): PreviewSession | null;
  /** Ends one session; true when it was open. */
  end(sessionId: string | undefined): boolean;
}

const TICKET_LIFETIME_MS = 30_000;
/** A session lasts this long past its last request. */
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;

interface Pending {
  readonly input: PreviewTicketInput;
  readonly expiresAt: number;
}

interface Live {
  readonly session: PreviewSession;
  lastSeen: number;
  /** Takes the session off the socket registry, which a revoke or a stop would close it through. */
  readonly release: () => void;
}

/**
 * The tickets and sessions of the preview listener. A session is registered with the device sockets as a socket
 * of its own, so a revoked device (`closeDevice`) and a stopped share (`closeListener`) end it with the same
 * calls that close a device's event streams.
 */
export function createPreviewSessions(deps: {
  readonly clock: Clock;
  readonly sockets: SocketRegistry;
}): PreviewSessions {
  const tickets = new Map<string, Pending>();
  const live = new Map<string, Live>();

  const now = (): number => deps.clock.now().getTime();

  function drop(sessionId: string): boolean {
    const entry = live.get(sessionId);
    if (entry === undefined) return false;
    live.delete(sessionId);
    entry.release();
    return true;
  }

  return {
    issue(input) {
      const at = now();
      for (const [key, entry] of tickets) {
        if (entry.expiresAt <= at) tickets.delete(key);
      }
      const ticket = randomBytes(24).toString('base64url');
      const expiresAt = at + TICKET_LIFETIME_MS;
      tickets.set(ticket, { input, expiresAt });
      return { ticket, expiresAt: new Date(expiresAt).toISOString() };
    },
    peek(ticket) {
      const entry = tickets.get(ticket);
      if (entry === undefined) return null;
      if (entry.expiresAt <= now()) {
        tickets.delete(ticket);
        return null;
      }
      return entry.input;
    },
    enter(ticket) {
      const entry = tickets.get(ticket);
      tickets.delete(ticket);
      if (entry === undefined || entry.expiresAt <= now()) return null;
      const sessionId = randomBytes(32).toString('base64url');
      const session: PreviewSession = {
        sessionId,
        projectId: entry.input.projectId,
        deviceId: entry.input.deviceId,
      };
      const release = deps.sockets.add(
        { scope: TicketScope.DevUi, deviceId: session.deviceId, listener: Listener.Preview },
        {
          close: () => {
            live.delete(sessionId);
          },
        },
      );
      live.set(sessionId, { session, lastSeen: now(), release });
      return { session, route: entry.input.route };
    },
    find(sessionId) {
      if (sessionId === undefined) return null;
      const entry = live.get(sessionId);
      if (entry === undefined) return null;
      const at = now();
      if (at - entry.lastSeen >= SESSION_IDLE_MS) {
        drop(sessionId);
        return null;
      }
      entry.lastSeen = at;
      return entry.session;
    },
    end(sessionId) {
      return sessionId === undefined ? false : drop(sessionId);
    },
  };
}
