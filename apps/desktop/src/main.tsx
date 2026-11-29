import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { resolveConnection, type HostRef } from './daemon/connection';
import { hostsAvailable, readHostState, type HostState } from './hosts/host-store';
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

function unpairedHost(state: HostState): Unpaired | null {
  const url = state.selected;
  if (url === null) return null;
  const entry = state.hosts.find((host) => host.url === url);
  if (entry?.paired === true) return null;
  return { host: { name: entry?.name ?? url, url }, keychainError: state.keychainError };
}

/** The app, or Pair Again in its place when the selected host can't be reached with a token. */
function mount(unpaired: Unpaired | null): void {
  createRoot(mountPoint).render(
    <StrictMode>
      <Root
        search={window.location.search}
        app={() =>
          unpaired === null ? (
            <App
              router={createAppRouter()}
              queryClient={new QueryClient()}
              resolve={resolveConnection}
            />
          ) : (
            <PairAgain host={unpaired.host} keychainError={unpaired.keychainError} />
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
      mount(unpairedHost(state));
    },
    () => {
      mount(null);
    },
  );
} else {
  mount(null);
}
