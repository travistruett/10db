import '@mantine/core/styles.css';
import '@mantine/code-highlight/styles.css';
import '@mantine/charts/styles.css';
import '@mantine/dropzone/styles.css';
import '@mantine/notifications/styles.css';
import 'mantine-datatable/styles.css';
import './light-surfaces.css';
import './plain-links.css';
import { CodeHighlightAdapterProvider } from '@mantine/code-highlight';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { RouterProvider, type AnyRouter } from '@tanstack/react-router';
import type { ComponentType, ReactNode } from 'react';
import { LinkConfirmHost } from './conversation/link-confirm';
import { shikiAdapter } from './conversation/shiki';
import type { ConnectionResolver } from './daemon/connection';
import { DaemonProvider, type ConnectingState, type DaemonIntervals } from './daemon/provider';
import { cssVariablesResolver, theme } from './theme';

export interface AppProps {
  /** The window's router, or the phone's. */
  readonly router: AnyRouter;
  readonly queryClient: QueryClient;
  readonly resolve: ConnectionResolver;
  readonly intervals?: DaemonIntervals;
  /** What the connecting screen adds when the first connection keeps failing: the phone's way to fix it. */
  readonly connectingHelp?: ReactNode;
  readonly connectingHelpAfterMs?: number;
  /** Drawn in place of the connecting screen: a host's window says the host is unreachable. */
  readonly connectingScreen?: ComponentType<ConnectingState>;
}

export function App({
  router,
  queryClient,
  resolve,
  intervals,
  connectingHelp,
  connectingHelpAfterMs,
  connectingScreen,
}: AppProps) {
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="dark"
    >
      {/* Where a drop on a Board card says how far its files are. */}
      <Notifications position="bottom-right" limit={4} />
      <CodeHighlightAdapterProvider adapter={shikiAdapter}>
        <QueryClientProvider client={queryClient}>
          <DaemonProvider
            resolve={resolve}
            {...(intervals ? { intervals } : {})}
            {...(connectingHelp === undefined ? {} : { connectingHelp })}
            {...(connectingHelpAfterMs === undefined ? {} : { connectingHelpAfterMs })}
            {...(connectingScreen === undefined ? {} : { connectingScreen })}
          >
            <RouterProvider router={router} />
            <LinkConfirmHost />
          </DaemonProvider>
        </QueryClientProvider>
      </CodeHighlightAdapterProvider>
    </MantineProvider>
  );
}
