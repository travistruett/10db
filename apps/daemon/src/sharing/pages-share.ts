import { Listener } from '../listeners';
import type { SocketRegistry } from '../devices';
import type { Logger } from '../log';
import type { ServeControl } from './serve-control';
import { describeProblem, isTendbMapping, mappingProblem, pagesRefusal } from './serve-mapping';
import type { ShareListener, ShareListenResult } from './share-listener';
import type { SharingSettings } from './sharing-settings';

/**
 * The second port of a share, which shows a project's own app. It follows the share and never holds it back: no
 * method here throws, and what went wrong is `problem()`, which the status shows beside a share that stays up.
 *
 * Nobody chose this port, so 10db takes nothing that is already on it: a mapping it did not make, even one that
 * looks like its own (`tailscale serve` in front of the builder's app), is left as it is and named as the problem.
 */
export interface PagesShare {
  /** Brings the pages port up, or puts back what is missing. Called whenever the share is up. */
  follow(cli: string, fqdn: string): Promise<void>;
  /** Unserves, then ends the sessions, then closes; an unserve that failed is owed. */
  stop(): Promise<void>;
  /** `https://<name>:<port>` while the listener is open; null when it is not. */
  origin(): string | null;
  problem(): string | null;
}

export function createPagesShare(deps: {
  readonly serveControl: ServeControl;
  readonly settings: SharingSettings;
  readonly listen: (port: number) => Promise<ShareListenResult>;
  readonly sockets: SocketRegistry;
  readonly mainPort: () => number;
  readonly log: Logger;
}): PagesShare {
  const { serveControl, settings } = deps;
  let open: { readonly listener: ShareListener; readonly port: number; fqdn: string } | null = null;
  let problem: string | null = null;

  /** Unserves what 10db mapped, so a later process on the port gets none of the tailnet's traffic. */
  async function unserve(): Promise<void> {
    const port = settings.pagesMapped();
    if (port === null) return;
    const removed = await serveControl.removeOwnMapping(port);
    settings.endPagesMapped(port, { owed: !removed });
  }

  async function close(): Promise<void> {
    deps.sockets.closeListener(Listener.Preview);
    const closing = open;
    open = null;
    if (closing === null) return;
    try {
      await closing.listener.close();
    } catch (error) {
      deps.log.warn({ error: String(error) }, 'sharing: the pages listener did not close cleanly');
    }
  }

  /** Brings the port up; the sentence saying why it can't be, or null. */
  async function bringUp(cli: string, fqdn: string, port: number): Promise<string | null> {
    const refusal = pagesRefusal(port, settings.port(), deps.mainPort());
    if (refusal !== null) {
      await unserve();
      await close();
      return refusal;
    }
    const status = await serveControl.read(cli);
    const found = mappingProblem(status, fqdn, port);
    if (found !== null) {
      // Someone put their own mapping there. Funnel is 10db's mapping still, once it is turned off again.
      if (found.kind !== 'funnel') settings.endPagesMapped(port, { owed: false });
      await close();
      return describeProblem(found, fqdn, port);
    }
    const owed = settings.unserveOwed();
    const mapped = isTendbMapping(status, fqdn, port);
    // Any entry on the port, also one still kept under a name this Mac had before: `serve` would write over it.
    const taken = status.TCP?.[String(port)] !== undefined;
    if (taken && settings.pagesMapped() !== port && !owed.includes(port)) {
      await close();
      return `Port ${String(port)} is already served in Tailscale by something else. Pick another port for pages, or free it with: tailscale serve --https=${String(port)} off`;
    }
    if (open === null) {
      const opened = await deps.listen(port);
      if (!opened.ok) {
        // A mapping an earlier run left would now carry the tailnet to whatever holds the port.
        await unserve();
        return `Port ${String(port)} is held by ${opened.holder ?? 'another process'}`;
      }
      open = { listener: opened.listener, port, fqdn };
    } else if (open.fqdn !== fqdn) {
      // A session opened under the Mac's old name has a cookie no browser sends to the new one.
      deps.sockets.closeListener(Listener.Preview);
      open.fqdn = fqdn;
    }
    // Written before the mapping is made, so a crash in between leaves none that 10db would not own up to.
    if (settings.pagesMapped() !== port) settings.setPagesMapped(port);
    if (owed.includes(port)) settings.writeUnserveOwed(owed.filter((one) => one !== port));
    if (mapped) return null;
    const failure = await serveControl.applyMapping(cli, port);
    await serveControl.read(cli);
    return failure;
  }

  return {
    async follow(cli, fqdn) {
      try {
        problem = await bringUp(cli, fqdn, settings.pagesPort());
      } catch (error) {
        deps.log.warn({ error: String(error) }, 'sharing: could not share the pages port');
        problem = error instanceof Error ? error.message : 'The pages port could not be shared';
      }
    },
    async stop() {
      try {
        await unserve();
      } catch (error) {
        deps.log.warn({ error: String(error) }, 'sharing: could not unserve the pages port');
      }
      await close();
      problem = null;
    },
    origin: () => (open === null ? null : `https://${open.fqdn}:${String(open.port)}`),
    problem: () => problem,
  };
}
