import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { resolveConnection } from './daemon/connection';
import type { ConnectingState } from './daemon/provider';
import { HostStateUnreadable } from './hosts/host-state-unreadable';
import { hostsAvailable, readHostState } from './hosts/host-store';
import { HostUnreachable } from './hosts/host-unreachable';
import { PairAgain } from './hosts/pair-again';
import { shownAtLoad, type Shown } from './hosts/shown-mac';
import { createAppRouter } from './router';
import { Root } from './root';
import { guardFileDrops } from './shell/file-drop-guard';

guardFileDrops(window);

const root = document.getElementById('root');
if (!root) throw new Error('index.html is missing #root');
const mountPoint = root;

/** The window's content for what it shows: the app, Pair Again, or why it can't read the list of Macs. */
function content(shown: Shown) {
  switch (shown.kind) {
    case 'unpaired':
      return (
        <PairAgain
          host={shown.host}
          keychainError={shown.keychainError}
          rejected={shown.rejected}
        />
      );
    case 'unreadable':
      return <HostStateUnreadable message={shown.message} />;
    case 'host': {
      const host = shown.host;
      const Unreachable = (state: ConnectingState) => <HostUnreachable host={host} {...state} />;
      return (
        <App
          router={createAppRouter()}
          queryClient={new QueryClient()}
          resolve={resolveConnection}
          connectingScreen={Unreachable}
        />
      );
    }
    case 'this-mac':
      return (
        <App
          router={createAppRouter()}
          queryClient={new QueryClient()}
          resolve={resolveConnection}
        />
      );
  }
}

/** The app, with the host's unreachable screen before it connects, or a screen in its place. */
function mount(shown: Shown): void {
  // Built on the first render that wants the app (a render frame never does), then kept, so the unreachable
  // screen and the query client keep their identity across renders.
  let built: ReturnType<typeof content> | undefined;
  createRoot(mountPoint).render(
    <StrictMode>
      <Root search={window.location.search} app={() => (built ??= content(shown))} />
    </StrictMode>,
  );
}

if (hostsAvailable()) {
  void shownAtLoad(readHostState).then(mount);
} else {
  mount({ kind: 'this-mac' });
}
