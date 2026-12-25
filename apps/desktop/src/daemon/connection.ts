import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { isTauri } from '../desktop/tauri';
import { DEV_UI_HANDOFF_KEY, takenHandOff } from '@10db/contracts';
import { HostUnpairedError, watchedHostFetch } from '../hosts/host-fetch';
import { readHostState } from '../hosts/host-store';
import { pinRemoteHost } from '../hosts/remote-host';
import { createDaemonClient } from './client';

export interface HostRef {
  readonly name: string;
  readonly url: string;
}

export interface DaemonConnection {
  readonly url: string;
  readonly token: string;
  /** The Mac this window shows when it is not this one. */
  readonly host?: HostRef;
  /** A screen being drawn for a session (Shape spec §5.5): the client sends reads only. */
  readonly readOnly?: boolean;
  /** A frame drawing a screen over the window's own token: the daemon holds it to a screen's reads. */
  readonly screenRead?: boolean;
  /** The fetch every call of this connection goes through, when it is not the page's own (the phone's, which watches for a 401). */
  readonly fetch?: typeof fetch;
}

export type ConnectionResolver = () => Promise<DaemonConnection>;

/** What `daemon_connection` returns; extra fields (pid, protocolVersion) are dropped. */
const DaemonConnectionSchema = z.object({ url: z.url(), token: z.string().min(1) });
/** The shell's answer also names the host it is for; null on This Mac. */
const ShellConnectionSchema = DaemonConnectionSchema.extend({
  host: z.object({ name: z.string().min(1), url: z.url() }).nullish(),
});

const DEV_DAEMON_URL = 'http://127.0.0.1:4317';
/** How long a host's `/events/head` lookup may take: with the health check's 5 s it fits the 8 s attempt. */
const HEAD_TIMEOUT_MS = 3_000;
/** Where `pnpm dev:factory`'s Vite answers the factory daemon's connection (`scripts/factory-vite.ts`). */
const FACTORY_CONNECTION_PATH = '/__tendb/factory-connection';

/**
 * The factory daemon's address and token, read fresh by the dev server on every connect, so a restarted 10db is
 * followed without restarting Vite. A refusal throws, and the provider asks again on its next try.
 */
async function factoryConnection(): Promise<DaemonConnection> {
  const response = await fetch(FACTORY_CONNECTION_PATH, { cache: 'no-store' });
  if (!response.ok)
    throw new Error(`The dev server has no 10db daemon to offer (${String(response.status)})`);
  return DaemonConnectionSchema.parse(await response.json());
}
/** Where a dev UI tab keeps the connection Open in Browser handed it, for its reloads. */
const HANDED_KEY = 'tendb.connection';

/**
 * The connection Open in Browser hands in this load's fragment: kept in the tab's session storage, for
 * its reloads, and removed from the address bar. Null when the fragment carries none.
 */
function takeHandOff(): DaemonConnection | null {
  const handed = takenHandOff(window.location.hash);
  if (handed === null) return null;
  try {
    sessionStorage.setItem(HANDED_KEY, JSON.stringify(handed));
  } catch {
    // Held for this load only.
  }
  window.history.replaceState(
    window.history.state,
    '',
    window.location.pathname + window.location.search,
  );
  return handed;
}

/** The connection an earlier load of this tab was handed; null when none was. */
function keptHandOff(): DaemonConnection | null {
  try {
    return takenHandOff(
      `#${DEV_UI_HANDOFF_KEY}=${encodeURIComponent(sessionStorage.getItem(HANDED_KEY) ?? '')}`,
    );
  } catch {
    return null;
  }
}

/** The selection the first call of this load read: the Mac every client of the load talks to. */
let pinned: { readonly selected: string | null } | undefined;

/** Another Mac was selected since this load began: reload onto it, and never answer with a connection. */
function reloadOntoAnotherMac(): Promise<never> {
  window.location.reload();
  return new Promise<never>(() => undefined);
}

/**
 * The shell's answer for the Mac this load pinned. The provider asks again on every failed health tick, and a
 * switch stops this Mac's daemon for up to 30 s, so a call lands inside every switch; one that reads another
 * selection reloads instead of building a client for another Mac under this load's caches.
 */
async function shellConnection(): Promise<DaemonConnection> {
  const state = await readHostState();
  pinned ??= { selected: state.selected };
  if (state.selected !== pinned.selected) return reloadOntoAnotherMac();
  if (state.selected !== null) {
    const url = state.selected;
    const entry = state.hosts.find((host) => host.url === url);
    if (entry?.paired !== true) {
      // The window shows Pair Again in place of the app from its load (`main.tsx`). An item gone or refused since
      // then (the secret is read only by `daemon_connection`) reloads into it rather than connecting for good.
      window.location.reload();
      throw new HostUnpairedError({ name: entry?.name ?? url, url });
    }
  }
  const { url, token, host } = ShellConnectionSchema.parse(await invoke('daemon_connection'));
  // The selection can change between the two reads; the answer names the Mac it is for.
  if ((host?.url ?? null) !== pinned.selected) return reloadOntoAnotherMac();
  pinRemoteHost(host ?? null);
  if (!host) return { url, token };
  const connection = { url, token, host, fetch: watchedHostFetch(host) };
  // `/health` answers a revoked token with the public form, which never reads as connected, so the host is asked
  // once whether the token stands: a 401 here has the shell mark it rejected for this launch, keeping the Keychain
  // item, and reloads to Pair Again. Bounded, so a lookup on a connection that hangs is given up rather than left
  // in flight.
  const head = await createDaemonClient(connection).events.head.$get(undefined, {
    init: { signal: AbortSignal.timeout(HEAD_TIMEOUT_MS) },
  });
  if (head.status === 401) throw new HostUnpairedError(host);
  return connection;
}

/**
 * In the app, the shell answers the Mac the window shows: this one's port as its daemon announced it and the
 * token the shell handed that daemon, or a host's url and the token the Keychain keeps for it. The first call of a load pins
 * `HostState.selected`; a later call that reads another selection reloads the window and never resolves, so a
 * client is never swapped onto another Mac in place. In a browser (Vite dev, Playwright), the connection comes
 * from the dev server under `pnpm dev:factory`, or from VITE_DAEMON_URL and VITE_DAEMON_TOKEN.
 */
export const resolveConnection: ConnectionResolver = async () => {
  if (isTauri()) return shellConnection();
  // Only a development-mode build reads a token here, so one in the build environment never lands in dist/.
  // The mode, not DEV: the e2e build is `--mode development` with NODE_ENV production (React's production
  // build), where DEV is false and MODE is still development. A shipped build has mode production.
  if (import.meta.env.MODE !== 'development') {
    throw new Error('A browser build has no daemon connection');
  }
  // A fresh hand-off first, then the dev server's own token, then what this tab was handed before.
  const handed = takeHandOff();
  if (handed !== null) return handed;
  if (import.meta.env.VITE_DAEMON_FACTORY === '1') return factoryConnection();
  const token = import.meta.env.VITE_DAEMON_TOKEN;
  if (token) return { url: import.meta.env.VITE_DAEMON_URL ?? DEV_DAEMON_URL, token };
  const kept = keptHandOff();
  if (kept !== null) return kept;
  throw new Error(
    "Open this page from the UI Workbench's Open in Browser in 10db, or set VITE_DAEMON_TOKEN to the daemon UI token (TENDB_DEV_UI_TOKEN)",
  );
};
