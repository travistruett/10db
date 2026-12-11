import { StrictMode, Suspense, use } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { resolveConnection } from './daemon/connection';
import type { ConnectingState } from './daemon/provider';
import { DaemonQueryClient } from './daemon/query-client';
import { HostStateLoading } from './hosts/host-state-loading';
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
          queryClient={new DaemonQueryClient()}
          resolve={resolveConnection}
          connectingScreen={Unreachable}
        />
      );
    }
    case 'this-mac':
      return (
        <App
          router={createAppRouter()}
          queryClient={new DaemonQueryClient()}
          resolve={resolveConnection}
        />
      );
  }
}

// Built once the Mac to show is known, then kept, so the unreachable screen and the query client keep their
// identity across renders.
let built: ReturnType<typeof content> | undefined;

/** The window's content once the shell has said which Mac it shows. */
function ShownContent({ shown }: { readonly shown: Promise<Shown> }) {
  const known = use(shown);
  built ??= content(known);
  return built;
}

// Asked on the first render that wants the app (a render frame never does). Until the shell answers, which can
// wait on a Keychain dialog, the window says what it is doing instead of staying blank.
let shown: Promise<Shown> | undefined;
const app = () => {
  shown ??= hostsAvailable()
    ? shownAtLoad(readHostState)
    : Promise.resolve<Shown>({ kind: 'this-mac' });
  return (
    <Suspense fallback={<HostStateLoading />}>
      <ShownContent shown={shown} />
    </Suspense>
  );
};

createRoot(mountPoint).render(
  <StrictMode>
    <Root search={window.location.search} app={app} />
  </StrictMode>,
);
