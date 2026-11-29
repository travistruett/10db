import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { resolveConnection, type HostRef } from './daemon/connection';
import type { ConnectingState } from './daemon/provider';
import { hostsAvailable, readHostState, type HostState } from './hosts/host-store';
import { HostUnreachable } from './hosts/host-unreachable';
import { PairAgain } from './hosts/pair-again';
import { createAppRouter } from './router';
import { Root } from './root';
import { guardFileDrops } from './shell/file-drop-guard';

guardFileDrops(window);

const root = document.getElementById('root');
if (!root) throw new Error('index.html is missing #root');
const mountPoint = root;

/** The selected host when this Mac holds no usable token for it, with the Keychain's refusal if it refused. */
interface Unpaired {
  readonly host: HostRef;
  readonly keychainError: string | null;
}

/** What the window shows: This Mac, a paired host, or a host it must pair again with. */
type Shown =
  | { readonly kind: 'this-mac' }
  | { readonly kind: 'host'; readonly host: HostRef }
  | ({ readonly kind: 'unpaired' } & Unpaired);

function shownMac(state: HostState): Shown {
  const url = state.selected;
  if (url === null) return { kind: 'this-mac' };
  const entry = state.hosts.find((host) => host.url === url);
  const host = { name: entry?.name ?? url, url };
  if (entry?.paired === true) return { kind: 'host', host };
  return { kind: 'unpaired', host, keychainError: state.keychainError };
}

/** The app, with the host's unreachable screen before it connects, or Pair Again in its place. */
function mount(shown: Shown): void {
  const Unreachable = (state: ConnectingState) =>
    shown.kind === 'host' ? <HostUnreachable host={shown.host} {...state} /> : null;
  createRoot(mountPoint).render(
    <StrictMode>
      <Root
        search={window.location.search}
        app={() =>
          shown.kind === 'unpaired' ? (
            <PairAgain host={shown.host} keychainError={shown.keychainError} />
          ) : (
            <App
              router={createAppRouter()}
              queryClient={new QueryClient()}
              resolve={resolveConnection}
              {...(shown.kind === 'host' ? { connectingScreen: Unreachable } : {})}
            />
          )
        }
      />
    </StrictMode>,
  );
}

if (hostsAvailable()) {
  // A shell that can't answer leaves the app to say so through its connecting screen.
  readHostState().then(
    (state) => {
      mount(shownMac(state));
    },
    () => {
      mount({ kind: 'this-mac' });
    },
  );
} else {
  mount({ kind: 'this-mac' });
}
