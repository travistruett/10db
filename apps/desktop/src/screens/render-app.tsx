import { WINDOW_READS } from '@10db/contracts';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { useState } from 'react';
import { App } from '../app';
import type { ConnectionResolver, DaemonConnection } from '../daemon/connection';
import { createAppRouter } from '../router';
import { RenderModeContext } from './render-context';
import type { RenderParams } from './render-params';

// Shape spec §5.5. The app inside a frame the window draws a screen in: the real app at one route,
// under a render token, with a client that sends reads only and a router that never leaves the screen.

/**
 * A paired device's frame reads over its window's own token, which the window hands it by message, never in
 * the address. Only the parent, from the app's own origin, is heard; every read says it is a screen's.
 */
function windowConnection(daemon: string): Promise<DaemonConnection> {
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== window.parent || event.origin !== window.location.origin) return;
      const data: unknown = event.data;
      if (typeof data !== 'object' || data === null) return;
      const { source, kind, token } = data as Record<string, unknown>;
      if (source !== 'tendb-screen' || kind !== 'token' || typeof token !== 'string') return;
      if (token === '') return;
      window.removeEventListener('message', onMessage);
      resolve({ url: daemon, token, readOnly: true, screenRead: true });
    };
    window.addEventListener('message', onMessage);
    window.parent.postMessage(
      { source: 'tendb-screen', kind: 'needs-token' },
      window.location.origin,
    );
  });
}

export function RenderApp({ params }: { readonly params: RenderParams }) {
  // Made once: a new router or client on every render would draw the screen again and again.
  const [router] = useState(() =>
    createAppRouter(createMemoryHistory({ initialEntries: [params.path] })),
  );
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
          mutations: { retry: false },
        },
      }),
  );
  const [resolve] = useState<ConnectionResolver>(() => {
    if (params.token !== WINDOW_READS)
      return () => Promise.resolve({ url: params.daemon, token: params.token, readOnly: true });
    // Asked once, at the first connect: the provider resolves again on every failed health check.
    let asked: Promise<DaemonConnection> | undefined;
    return () => (asked ??= windowConnection(params.daemon));
  });
  return (
    <RenderModeContext value={params}>
      <App router={router} queryClient={queryClient} resolve={resolve} />
    </RenderModeContext>
  );
}
