import { randomBytes } from 'node:crypto';
import { TicketScope, type DeviceId, type ProjectId } from '@10db/contracts';
import type { Clock } from '../clock';
import type { SocketLike, SocketRegistry, TicketOwner } from '../devices';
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
  /** The cookie's value: the project's id, a dot and 32 random bytes. */
  readonly sessionId: string;
}

export interface PreviewSessions {
  /** 24 random bytes, base64url, good for 30 seconds and one `enter`. */
  issue(input: PreviewTicketInput): PreviewTicket;
  /** What a ticket would open, without spending it; null when unknown, spent or late. */
  peek(ticket: string): PreviewTicketInput | null;
  /** Spends the ticket and opens a session; null when it is unknown, spent or late. */
  enter(ticket: string): { readonly session: PreviewSession; readonly route: string } | null;
  /** The session a cookie value names, renewed by this use; null when none, ended or idle too long. */
  find(sessionId: string | undefined): PreviewSession | null;
  /** Ends one session and closes everything proxied for it that is still open. */
  end(sessionId: string | undefined): void;
  /** Where what is open for the session is kept, so it closes with the session as well as with its device. */
  socketsOf(session: PreviewSession): Pick<SocketRegistry, 'add'>;
}

const TICKET_LIFETIME_MS = 30_000;
/** A session lasts this long past its last request. */
const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;

interface Pending {
  readonly input: PreviewTicketInput;
  readonly expiresAt: number;
  readonly release: () => void;
}

interface Live {
  readonly session: PreviewSession;
  lastSeen: number;
  readonly proxied: Set<SocketLike>;
  /** Takes the session off the socket registry, which a revoke or a stop would close it through. */
  readonly release: () => void;
}

/**
 * The project a session cookie was for, read from the cookie alone. It says whose site data the browser may still
 * hold, also after the session ended or 10db restarted; it opens nothing.
 */
export function projectOfCookie(sessionId: string): string {
  return sessionId.slice(0, Math.max(0, sessionId.indexOf('.')));
}

/**
 * The tickets and sessions of the preview listener, in memory only. Each is registered with the device sockets as a
 * socket of its own, so a revoked device (`closeDevice`) and a stopped share (`closeListener`) end it with the same
 * calls that close a device's event streams.
 */
export function createPreviewSessions(deps: {
  readonly clock: Clock;
  readonly sockets: SocketRegistry;
}): PreviewSessions {
  const tickets = new Map<string, Pending>();
  const live = new Map<string, Live>();

  const now = (): number => deps.clock.now().getTime();

  function drop(sessionId: string): void {
    const entry = live.get(sessionId);
    if (entry === undefined) return;
    live.delete(sessionId);
    entry.release();
    for (const socket of [...entry.proxied]) socket.close(4401, 'preview ended');
  }

  return {
    issue(input) {
      const at = now();
      for (const [key, entry] of tickets) {
        if (entry.expiresAt > at) continue;
        entry.release();
        tickets.delete(key);
      }
      const ticket = randomBytes(24).toString('base64url');
      const expiresAt = at + TICKET_LIFETIME_MS;
      const release = deps.sockets.add(ownerOf(input), {
        close: () => {
          tickets.delete(ticket);
        },
      });
      tickets.set(ticket, { input, expiresAt, release });
      return { ticket, expiresAt: new Date(expiresAt).toISOString() };
    },
    peek(ticket) {
      const entry = tickets.get(ticket);
      return entry === undefined || entry.expiresAt <= now() ? null : entry.input;
    },
    enter(ticket) {
      const entry = tickets.get(ticket);
      if (entry === undefined) return null;
      tickets.delete(ticket);
      entry.release();
      if (entry.expiresAt <= now()) return null;
      const { projectId, deviceId, route } = entry.input;
      const sessionId = `${projectId}.${randomBytes(32).toString('base64url')}`;
      const session: PreviewSession = { sessionId, projectId, deviceId };
      // Its proxied sockets are in the registry under the same owner, so what closes this closes them.
      const release = deps.sockets.add(ownerOf(session), {
        close: () => {
          live.delete(sessionId);
        },
      });
      live.set(sessionId, { session, lastSeen: now(), proxied: new Set(), release });
      return { session, route };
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
      if (sessionId !== undefined) drop(sessionId);
    },
    socketsOf(session) {
      return {
        add(owner, socket) {
          const release = deps.sockets.add(owner, socket);
          const proxied = live.get(session.sessionId)?.proxied;
          proxied?.add(socket);
          return () => {
            release();
            proxied?.delete(socket);
          };
        },
      };
    },
  };
}

/** What a ticket, a session and all that is open for it are filed under in the socket registry. */
export function ownerOf({ deviceId }: PreviewOwner): TicketOwner {
  return { scope: TicketScope.DevUi, deviceId, listener: Listener.Preview };
}
