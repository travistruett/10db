import { z } from 'zod';
import { connectionRoute } from './factory-connection-route.ts';

/** The e2e runner's own daemon, named in the environment of each worker's `vite preview`. */
const PreviewDaemon = z.object({
  TENDB_E2E_DAEMON_URL: z.url(),
  TENDB_E2E_DAEMON_TOKEN: z.string().min(1),
});

/**
 * The e2e's one UI build is made for `VITE_DAEMON_FACTORY`, so its page asks its server where the daemon is. Each
 * worker's preview server answers with that worker's daemon, so the build carries no address or token. Only a
 * preview server started with the two variables answers; the dev server and every other build never do, and
 * the token is the e2e daemon's fixed test token.
 */
export function previewConnectionRoute(
  env: Readonly<Record<string, string | undefined>>,
  /** The preview server's own host and port, which the page's request must name. */
  host: string,
): ReturnType<typeof connectionRoute> | null {
  const daemon = PreviewDaemon.safeParse(env);
  if (!daemon.success) return null;
  const body = {
    url: daemon.data.TENDB_E2E_DAEMON_URL,
    token: daemon.data.TENDB_E2E_DAEMON_TOKEN,
  };
  return connectionRoute(host, () => ({ status: 200, body }));
}
