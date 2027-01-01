import type { Page } from '@playwright/test';

// The desktop shell's edge, for a flow that needs what only the Tauri window has (a Preview's picks, hosts):
// an init script standing in for Tauri's IPC, as `@tauri-apps/api/mocks` does in unit tests. It answers
// `host_state` with no hosts and `daemon_connection` with the e2e daemon, so the UI still runs against
// the real daemon; it records every command the UI sends the shell and lets the spec emit an event the
// shell would. `fakeTauriShell` answers the host commands from the spec's own process instead.

/** What the stand-in records, read back by the spec. */
export interface TauriCall {
  readonly cmd: string;
  readonly args: unknown;
}

/** Installs the stand-in; run as an init script, with the e2e daemon's address and token. */
export function fakeTauriWindow(connection: {
  readonly url: string;
  readonly token: string;
}): void {
  const callbacks = new Map<number, (event: unknown) => void>();
  const listeners: { event: string; id: number }[] = [];
  const calls: TauriCall[] = [];
  let next = 1;
  /** The channel the last recording's events go to, and how many it has had, which each message says. */
  const recording = { channel: 0, sent: 0 };
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { windowLabel: 'main', label: 'main' },
      },
      transformCallback(callback: (event: unknown) => void) {
        const id = next++;
        callbacks.set(id, callback);
        return id;
      },
      unregisterCallback(id: number) {
        callbacks.delete(id);
      },
      convertFileSrc: (path: string) => path,
      invoke(cmd: string, args: Record<string, unknown> = {}) {
        calls.push({ cmd, args });
        // The binding `fakeTauriShell` exposes; the names are repeated here, since this runs in the page.
        const shell = (window as { tendbShell?: (cmd: string, args: unknown) => Promise<unknown> })
          .tendbShell;
        const hostCommands = [
          'host_state',
          'daemon_connection',
          'save_host',
          'select_host',
          'reject_host_token',
          'remove_host',
        ];
        if (shell !== undefined && hostCommands.includes(cmd)) return shell(cmd, args);
        if (cmd === 'host_state')
          return Promise.resolve({ hosts: [], selected: null, keychainError: null });
        if (cmd === 'daemon_connection')
          return Promise.resolve({ ...connection, protocolVersion: 1, pid: 1, host: null });
        if (cmd === 'plugin:event|listen') {
          listeners.push({ event: String(args['event']), id: Number(args['handler']) });
          return Promise.resolve(args['handler']);
        }
        if (cmd === 'dictation_start') {
          const channel = args['onEvent'] as { readonly id: number };
          Object.assign(recording, { channel: channel.id, sent: 0 });
          return Promise.resolve('recording');
        }
        if (cmd === 'plugin:notification|is_permission_granted') return Promise.resolve(false);
        if (cmd === 'plugin:notification|request_permission') return Promise.resolve('denied');
        return Promise.resolve(null);
      },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
    tauriCalls: calls,
    emitTauri(event: string, payload: unknown) {
      for (const listener of listeners)
        if (listener.event === event)
          callbacks.get(listener.id)?.({ event, id: listener.id, payload });
    },
    /** What the dictation helper would say of the recording that was started last. */
    emitDictation(message: unknown) {
      callbacks.get(recording.channel)?.({ index: recording.sent, message });
      recording.sent += 1;
    },
  });
}

interface ShellHost {
  readonly name: string;
  readonly url: string;
}

/** What the fake shell holds, read back by the spec: it lives in Node and never enters the page's storage. */
export interface FakeShellState {
  readonly hosts: readonly ShellHost[];
  readonly selected: string | null;
  /** The urls the Keychain holds an item for. */
  readonly paired: readonly string[];
  /** The urls whose token something answered 401 to since the last retry; their items are kept. */
  readonly rejected: readonly string[];
}

/** A host command the fake shell refuses, as the real one answers an `Err`. */
class ShellRefusal extends Error {
  override readonly name = 'ShellRefusal';
}

function stringArg(args: unknown, name: string): string {
  const value: unknown = typeof args === 'object' && args !== null ? Reflect.get(args, name) : null;
  if (typeof value !== 'string') throw new ShellRefusal(`${name} is missing`);
  return value;
}

/**
 * Stands in for the shell's host list and Keychain in `page`: the list and the tokens live in this process, so they
 * survive a reload, and the page holds a token only in memory, from `daemon_connection`. This Mac is `thisMac`.
 */
export async function fakeTauriShell(
  page: Page,
  thisMac: { readonly url: string; readonly token: string },
): Promise<{ state: () => FakeShellState }> {
  let hosts: ShellHost[] = [];
  let selected: string | null = null;
  const tokens = new Map<string, string>();
  const rejected = new Set<string>();
  const answer = (cmd: string, args: unknown): unknown => {
    switch (cmd) {
      case 'host_state':
        if (typeof args === 'object' && args !== null && Reflect.get(args, 'retry') === true)
          rejected.clear();
        return {
          hosts: hosts.map((host) => ({
            ...host,
            paired: tokens.has(host.url) && !rejected.has(host.url),
            rejected: rejected.has(host.url),
          })),
          selected,
          keychainError: null,
        };
      case 'daemon_connection': {
        const host = hosts.find((listed) => listed.url === selected);
        if (host === undefined) return { ...thisMac, protocolVersion: 1, pid: 1, host: null };
        const token = tokens.get(host.url);
        if (token === undefined)
          throw new ShellRefusal(
            `This Mac is no longer paired with ${host.name}. To pair it again, open Settings › Devices on ${host.name}, press Pair a Device, and type the code it shows into Pair Again here.`,
          );
        return { url: host.url, token, protocolVersion: null, pid: null, host };
      }
      case 'save_host': {
        const url = stringArg(args, 'url');
        hosts = [
          ...hosts.filter((host) => host.url !== url),
          { name: stringArg(args, 'name'), url },
        ];
        tokens.set(url, stringArg(args, 'token'));
        rejected.delete(url);
        selected = url;
        return null;
      }
      case 'select_host': {
        const url: unknown =
          typeof args === 'object' && args !== null ? Reflect.get(args, 'url') : null;
        selected = typeof url === 'string' ? url : null;
        return null;
      }
      case 'reject_host_token':
        rejected.add(stringArg(args, 'url'));
        return null;
      case 'remove_host': {
        const url = stringArg(args, 'url');
        hosts = hosts.filter((host) => host.url !== url);
        tokens.delete(url);
        rejected.delete(url);
        if (selected === url) selected = null;
        return null;
      }
      default:
        throw new ShellRefusal(`No host command ${cmd}`);
    }
  };
  await page.exposeBinding('tendbShell', (_source, cmd: string, args: unknown) =>
    answer(cmd, args),
  );
  await page.addInitScript(fakeTauriWindow, thisMac);
  return {
    state: () => ({ hosts, selected, paired: [...tokens.keys()], rejected: [...rejected] }),
  };
}
