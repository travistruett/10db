import { HealthResponse, PROTOCOL_VERSION } from '@10db/contracts';
import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { VersionMismatch } from '../shell/version-mismatch';
import { StartupScreen } from '../startup/startup-screen';
import {
  readShellStartup,
  type ConnectionAttempt,
  type ShellStartupReader,
} from '../startup/startup-steps';
import { createDaemonClient, readJson, type DaemonClient } from './client';
import type { ConnectionResolver, DaemonConnection, HostRef } from './connection';

/** How often a connected UI checks the daemon is still there. */
export const HEALTH_INTERVAL_MS = 5_000;
/** How often a disconnected UI asks where the daemon is and tries again. */
export const RECONNECT_INTERVAL_MS = 1_000;
/** How long a health check of a connected daemon may take before it counts as down; below the poll interval. */
export const HEALTH_TIMEOUT_MS = 2_000;
/**
 * How long a health check may take while looking for a daemon again. A daemon that has just started, or a Mac
 * under load, answers slowly, and a timeout that gives up on it keeps the window out for as long as it stays slow.
 */
export const RECONNECT_HEALTH_TIMEOUT_MS = 5_000;
/**
 * The longest one whole attempt (asking where the daemon is, then its health) may take. It bounds the attempt
 * itself rather than one request in it, so a lookup that never returns can't stop the next try from being made.
 */
export const ATTEMPT_DEADLINE_MS = RECONNECT_HEALTH_TIMEOUT_MS + 3_000;

export interface DaemonIntervals {
  readonly healthy: number;
  readonly disconnected: number;
  /** Overrides `ATTEMPT_DEADLINE_MS`. */
  readonly attemptDeadline?: number;
}

const DEFAULT_INTERVALS: DaemonIntervals = {
  healthy: HEALTH_INTERVAL_MS,
  disconnected: RECONNECT_INTERVAL_MS,
};

class AttemptTimeoutError extends Error {
  override readonly name = 'AttemptTimeoutError';
  constructor() {
    super('The daemon did not answer in time');
  }
}

/** `work`'s result, or an `AttemptTimeoutError` once `ms` pass; the work is left to finish unheard. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AttemptTimeoutError());
    }, ms);
    work.then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export type DaemonStatus =
  | {
      readonly kind: 'connecting';
      readonly lastError: string | null;
      /** When the first attempt failed; null until one has. */
      readonly since: number | null;
    }
  | {
      readonly kind: 'connected';
      readonly startedAt: string;
      readonly commit: string | null;
      /** Every origin that is 10db's own dev UI now, a live pass copy's among them. */
      readonly devUiOrigins: readonly string[];
    }
  | {
      readonly kind: 'reconnecting';
      readonly since: number;
      /** Asks the daemon's health again at once, instead of waiting for the next tick. */
      readonly retry: () => void;
    }
  | {
      readonly kind: 'mismatch';
      readonly daemonVersion: number;
      /** The commit the answering daemon was built from; null for a source run. */
      readonly commit: string | null;
      /** The Mac whose daemon answered, when it is not this one. */
      readonly host?: HostRef;
    };

/** What a connecting screen draws from: the last failure, since when, and a way to try again at once. */
export interface ConnectingState {
  readonly lastError: string | null;
  readonly since: number | null;
  readonly retry: () => void;
}

interface DaemonValue {
  readonly client: DaemonClient;
  readonly connection: DaemonConnection;
}

const DaemonContext = createContext<DaemonValue | null>(null);
const StatusContext = createContext<DaemonStatus>({
  kind: 'connecting',
  lastError: null,
  since: null,
});

export interface DaemonProviderProps {
  readonly resolve: ConnectionResolver;
  readonly intervals?: DaemonIntervals;
  /** What the connecting screen adds once the first connection has failed and `connectingHelpAfterMs` has passed. */
  readonly connectingHelp?: ReactNode;
  /** Counted from when the connecting screen shows; `CONNECTING_HELP_AFTER_MS` by default. */
  readonly connectingHelpAfterMs?: number;
  /** Drawn in place of the startup screen until the first connection: a host's window says the host is unreachable. */
  readonly connectingScreen?: ComponentType<ConnectingState>;
  /** What the desktop shell knows about the daemon's start; the app's own by default, and nothing in a browser. */
  readonly readShell?: ShellStartupReader;
  readonly children: ReactNode;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function sameConnection(a: DaemonConnection, b: DaemonConnection): boolean {
  return a.url === b.url && a.token === b.token;
}

/** How long the connecting screen waits, from when it shows, before it adds its help to a failed connection. */
const CONNECTING_HELP_AFTER_MS = 10_000;

/**
 * The first answer is shown as the mark filling when the builder has already been looking at the startup
 * screen this long; a daemon that answers at once never flashes it.
 */
const FILL_SHOWN_AFTER_MS = 400;
/** How long the filled mark stays before the app takes its place. */
const FILL_HOLD_MS = 600;
/** How many connection attempts the screen keeps for its step list. */
const ATTEMPTS_KEPT = 12;

/**
 * Finds the daemon, checks its health and protocol version, and keeps checking. The app renders
 * only after the first healthy answer; after that, an outage shows as `reconnecting` while the
 * views stay up. While disconnected it re-resolves the connection on every try, because a
 * restarted sidecar listens on a new port.
 */
export function DaemonProvider({
  resolve,
  intervals = DEFAULT_INTERVALS,
  connectingHelp,
  connectingHelpAfterMs = CONNECTING_HELP_AFTER_MS,
  connectingScreen: Connecting,
  readShell = readShellStartup,
  children,
}: DaemonProviderProps) {
  const [value, setValue] = useState<DaemonValue | null>(null);
  const [status, setStatus] = useState<DaemonStatus>({
    kind: 'connecting',
    lastError: null,
    since: null,
  });
  const retryNow = useRef<() => void>(() => undefined);
  const [loadedAt] = useState(() => Date.now());
  const [tries, setTries] = useState<readonly ConnectionAttempt[]>([]);
  // Set once the startup screen has let go: at the first answer, or after the mark has filled.
  const [revealed, setRevealed] = useState(false);
  const { healthy: healthyMs, disconnected: disconnectedMs } = intervals;
  const deadlineMs = intervals.attemptDeadline ?? ATTEMPT_DEADLINE_MS;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fillTimer: ReturnType<typeof setTimeout> | undefined;
    let tryCount = 0;
    let current: DaemonValue | null = null;
    let healthy = false;
    let everConnected = false;
    let mismatched = false;
    let downSince: number | null = null;
    let attempts = 0;
    let ticking = false;
    let tickAgain = false;

    /** Adds one finished attempt to the startup screen's steps. */
    function noteTry(error: string | null): void {
      const number = ++tryCount;
      setTries((kept) => [...kept.slice(1 - ATTEMPTS_KEPT), { number, at: Date.now(), error }]);
    }

    /** Asks where the daemon is (when not connected) and for its health. */
    async function attempt(): Promise<HealthResponse & { readonly active: DaemonValue }> {
      const mine = ++attempts;
      const known = current;
      // Not connected: the address and token are read again, because a restarted daemon has new ones.
      const searching = !healthy || known === null;
      let active: DaemonValue;
      if (known === null || searching) {
        const connection = await resolve();
        active =
          known !== null && sameConnection(known.connection, connection)
            ? known
            : { connection, client: createDaemonClient(connection) };
        // An attempt that outlived its deadline must not put an older address over a newer one.
        if (mine === attempts) current = active;
      } else {
        active = known;
      }
      const health = await readJson(
        await active.client.health.$get(undefined, {
          init: {
            signal: AbortSignal.timeout(
              searching ? RECONNECT_HEALTH_TIMEOUT_MS : HEALTH_TIMEOUT_MS,
            ),
          },
        }),
        HealthResponse,
      );
      return { ...health, active };
    }

    async function tick(): Promise<void> {
      // One attempt at a time: a wake during one runs the next as soon as it ends.
      if (ticking) {
        tickAgain = true;
        return;
      }
      ticking = true;
      clearTimeout(timer);
      try {
        const { active, ...health } = await withDeadline(attempt(), deadlineMs);
        if (stopped) return;
        const first = !everConnected;
        healthy = true;
        everConnected = true;
        downSince = null;
        if (first) {
          noteTry(null);
          // A builder who has been looking at the startup screen sees the mark fill; a daemon that
          // answers at once, or a window set to reduce motion, goes straight to the app.
          if (Date.now() - loadedAt < FILL_SHOWN_AFTER_MS || prefersReducedMotion()) {
            setRevealed(true);
          } else {
            fillTimer = setTimeout(() => {
              setRevealed(true);
            }, FILL_HOLD_MS);
          }
        }
        setValue(active);
        mismatched = health.protocolVersion !== PROTOCOL_VERSION;
        setStatus(
          !mismatched
            ? {
                kind: 'connected',
                startedAt: health.startedAt,
                commit: health.commit,
                devUiOrigins: health.devUiOrigins,
              }
            : {
                kind: 'mismatch',
                daemonVersion: health.protocolVersion,
                commit: health.commit,
                ...(active.connection.host ? { host: active.connection.host } : {}),
              },
        );
      } catch (error) {
        if (stopped) return;
        healthy = false;
        downSince ??= Date.now();
        const reason = error instanceof Error ? error.message : String(error);
        if (!everConnected) noteTry(reason);
        // A daemon of another version that stops answering keeps the mismatch screen: the app mounts
        // only for one that matches.
        if (!mismatched)
          setStatus(
            everConnected
              ? {
                  kind: 'reconnecting',
                  since: downSince,
                  retry: () => {
                    retryNow.current();
                  },
                }
              : { kind: 'connecting', lastError: reason, since: downSince },
          );
      }
      // Both branches above return when the effect stopped during an await; nothing since can stop it.
      ticking = false;
      if (tickAgain) {
        tickAgain = false;
        void tick();
        return;
      }
      timer = setTimeout(
        () => {
          void tick();
        },
        healthy ? healthyMs : disconnectedMs,
      );
    }

    // A page coming back (a phone's screen on, the app brought forward, the network back) asks at once instead of
    // waiting on a timer the browser held while it was away, and a status shown as healthy is checked again.
    const wake = (): void => {
      if (document.visibilityState !== 'visible') return;
      void tick();
    };
    retryNow.current = () => {
      void tick();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('online', wake);
    window.addEventListener('focus', wake);

    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(fillTimer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('focus', wake);
    };
  }, [resolve, healthyMs, disconnectedMs, deadlineMs, loadedAt]);

  if (status.kind === 'mismatch') {
    return (
      <StatusContext value={status}>
        <VersionMismatch
          daemonVersion={status.daemonVersion}
          commit={status.commit}
          onRetry={() => {
            retryNow.current();
          }}
          {...(status.host ? { host: status.host } : {})}
        />
      </StatusContext>
    );
  }
  // A host's window draws its own screen until the host answers, then the app at once: this Mac's startup
  // screen and its shell steps say nothing about another Mac.
  if (Connecting !== undefined) {
    if (value === null)
      return (
        <Connecting
          lastError={status.kind === 'connecting' ? status.lastError : null}
          since={status.kind === 'connecting' ? status.since : null}
          retry={() => {
            retryNow.current();
          }}
        />
      );
  } else if (value === null || !revealed)
    return (
      <StartupScreen
        loadedAt={loadedAt}
        attempts={tries}
        answered={value !== null}
        readShell={readShell}
        help={connectingHelp}
        helpAfterMs={connectingHelpAfterMs}
      />
    );
  return (
    <StatusContext value={status}>
      <DaemonContext value={value}>{children}</DaemonContext>
    </StatusContext>
  );
}

/** The client for the connected daemon. Only valid below a connected `DaemonProvider`. */
export function useDaemon(): DaemonValue {
  const value = use(DaemonContext);
  if (!value) throw new Error('useDaemon must be used inside a connected DaemonProvider');
  return value;
}

export function useDaemonStatus(): DaemonStatus {
  return use(StatusContext);
}
