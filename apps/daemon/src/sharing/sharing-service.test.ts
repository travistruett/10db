import { EventType, SharingState } from '@10db/contracts';
import { createTestStore, getAppSetting, setAppSetting } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ManualClock } from '../clock';
import { createSocketRegistry } from '../devices';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import type { ShareListenResult } from './share-listener';
import { createSharingService } from './sharing-service';
import type { CliResult, TailscaleRun } from './tailscale-cli';

const FQDN = 'mac.tail1234.ts.net';
const PORT = 4319;
const PAGES_PORT = 4320;
const KEY = `${FQDN}:${String(PORT)}`;

interface Serve {
  readonly TCP?: Readonly<Record<string, unknown>>;
  readonly Web?: Readonly<Record<string, unknown>>;
  readonly AllowFunnel?: Readonly<Record<string, boolean>>;
}
/** What `tailscale serve` reports for one port served to the same port on this Mac. */
const served = (port: number) => ({
  TCP: { [String(port)]: { HTTPS: true } },
  Web: {
    [`${FQDN}:${String(port)}`]: {
      Handlers: { '/': { Proxy: `http://127.0.0.1:${String(port)}` } },
    },
  },
});
const without = (record: Readonly<Record<string, unknown>> | undefined, key: string) =>
  Object.fromEntries(Object.entries(record ?? {}).filter(([name]) => name !== key));
const portOf = (flag: string | undefined): number => Number(flag?.replace('--https=', ''));

const together = (one: Serve, other: Serve): Serve => ({
  TCP: { ...one.TCP, ...other.TCP },
  Web: { ...one.Web, ...other.Web },
});

const TENDB_SERVE = served(PORT);
/** Both ports, as a share leaves them. */
const SHARED = together(TENDB_SERVE, served(PAGES_PORT));
const ELSEWHERE_SERVE = {
  TCP: { [String(PORT)]: { HTTPS: true } },
  Web: { [KEY]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } },
};
const TAILSCALE_STATUS = {
  BackendState: 'Running',
  Version: '1.104.7',
  CertDomains: [FQDN],
  Self: { DNSName: `${FQDN}.`, UserID: 1, Tags: null },
  User: { '1': { LoginName: 'me@example.com' } },
};

const ok = (stdout = ''): CliResult => ({ code: 0, stdout, stderr: '', timedOut: false });

/** The data of `sharing.changed`: the state it reports. */
const SharingChangedData = z.object({ state: z.enum(SharingState) });

let state: StateStore;
let closeStore: () => void;
let order: string[];
let calls: string[];
let serveJson: Serve;
/** What holds the pages port; null when it is free. */
let pagesHolder: string | null;
let listenCalls: number;
let failUnserve: boolean;
/** How many reads of `serve status` time out once a mapping has been removed. */
let failReadsAfterUnserve: number;
let failingReads: number;
let clock: ManualClock;
/** What the CLI lookup returns; null is a Mac with no Tailscale installed. */
let cliPath: string | null;
/** The state of each `sharing.changed` event, in the order they were published. */
let sharingStates: SharingState[];

/** A Tailscale that answers status, tracks serve mappings and records every call. */
const run: TailscaleRun = (args) => {
  const line = args.join(' ');
  calls.push(line);
  if (line === 'status --json') return Promise.resolve(ok(JSON.stringify(TAILSCALE_STATUS)));
  if (line === 'serve status --json') {
    if (failingReads > 0) {
      failingReads -= 1;
      return Promise.resolve({ code: 1, stdout: '', stderr: '', timedOut: true });
    }
    return Promise.resolve(ok(JSON.stringify(serveJson)));
  }
  if (args[0] === 'serve' && args[1] === '--bg') {
    serveJson = together(serveJson, served(portOf(args[2])));
    return Promise.resolve(ok());
  }
  if (args[0] === 'serve' && args[2] === 'off') {
    const port = portOf(args[1]);
    order.push(port === PORT ? 'unserve' : 'unserve pages');
    if (failUnserve) {
      return Promise.resolve({ code: 1, stdout: '', stderr: 'boom', timedOut: false });
    }
    serveJson = {
      TCP: without(serveJson.TCP, String(port)),
      Web: without(serveJson.Web, `${FQDN}:${String(port)}`),
    };
    failingReads = failReadsAfterUnserve;
    return Promise.resolve(ok());
  }
  return Promise.resolve(ok());
};

/** `cli` is the Tailscale CLI's path, or null where Tailscale is not installed. */
function make(cli: string | null = '/usr/local/bin/tailscale') {
  cliPath = cli;
  const sockets = createSocketRegistry();
  sockets.add(
    { scope: 'full', deviceId: null, listener: 'share' },
    {
      close: () => {
        order.push('closeListener');
      },
    },
  );
  const listen = (): Promise<ShareListenResult> => {
    listenCalls += 1;
    return Promise.resolve({
      ok: true,
      listener: {
        port: PORT,
        close: () => {
          order.push('close');
          return Promise.resolve();
        },
      },
    });
  };
  return createSharingService({
    state,
    clock,
    log: silentLogger,
    cli: () => cliPath,
    run: () => run,
    listen,
    listenPages: (port) =>
      Promise.resolve(
        pagesHolder !== null
          ? { ok: false, holder: pagesHolder }
          : {
              ok: true,
              listener: {
                port,
                close: () => {
                  order.push('close pages');
                  return Promise.resolve();
                },
              },
            },
      ),
    sockets,
    mainPort: () => 4318,
  });
}

beforeEach(() => {
  const created = createTestStore();
  closeStore = created.close;
  sharingStates = [];
  const bus = createEventBus();
  bus.subscribe((event) => {
    if (event.type === EventType.SharingChanged) {
      sharingStates.push(SharingChangedData.parse(event.data).state);
    }
  });
  state = createStateStore(created.store, bus);
  order = [];
  calls = [];
  serveJson = {};
  listenCalls = 0;
  failUnserve = false;
  failReadsAfterUnserve = 0;
  failingReads = 0;
  pagesHolder = null;
  clock = new ManualClock();
});
afterEach(() => {
  closeStore();
});

describe('the sharing service', () => {
  it('shares only its own mapping and unserves before it closes', async () => {
    const service = make();
    service.status();
    await service.start();
    expect(calls.some((call) => call.startsWith('cert'))).toBe(false);

    await service.requestCertificate();
    expect(calls.filter((call) => call.startsWith('cert'))).toHaveLength(1);

    const shared = await service.set({ enabled: true, port: PORT });
    expect(shared.state).toBe('ready');
    expect(calls).toContain(`serve --bg --https=${String(PORT)} http://127.0.0.1:${String(PORT)}`);

    await service.stop();
    expect(order).toEqual(['unserve pages', 'close pages', 'unserve', 'closeListener', 'close']);
    expect(serveJson).toEqual({ TCP: {}, Web: {} });
  });

  it('never removes a mapping that points elsewhere', async () => {
    const service = make();
    await service.requestCertificate();
    serveJson = ELSEWHERE_SERVE;
    await expect(service.set({ enabled: true, port: PORT })).rejects.toThrow(/already maps/);
    await service.set({ enabled: false });
    await service.stop();
    expect(order).not.toContain('unserve');
    expect(listenCalls).toBe(0);
  });

  it('does not listen at start with Funnel on the port', async () => {
    const service = make();
    await service.requestCertificate();
    state.write((ctx) => {
      setAppSetting(ctx, 'sharing.enabled', true);
      setAppSetting(ctx, 'sharing.port', PORT);
    });
    serveJson = { ...TENDB_SERVE, AllowFunnel: { [KEY]: true } };
    await service.start();
    expect(listenCalls).toBe(0);
    expect(service.status().state).toBe('paused');
    expect(order).not.toContain('unserve');
  });

  it('leaves the CLI alone when this daemon never shared', async () => {
    const service = make();
    await service.stop();
    expect(calls).toEqual([]);
  });

  it('records no owed unserve when Stop follows a daemon that never shared', async () => {
    const service = make(null);
    await service.set({ enabled: false });
    expect(getAppSetting(state.db, 'sharing.unserveOwed')).toBeUndefined();
  });

  it('retries an unserve that failed on Stop at the next start', async () => {
    const first = make();
    await first.requestCertificate();
    await first.set({ enabled: true, port: PORT });
    failUnserve = true;
    await first.set({ enabled: false });
    expect(serveJson).toEqual(SHARED);
    expect(getAppSetting(state.db, 'sharing.unserveOwed')).toEqual([PAGES_PORT, PORT]);
    await first.stop();
    expect(getAppSetting(state.db, 'sharing.unserveOwed')).toEqual([PAGES_PORT, PORT]);
    failUnserve = false;

    await make().start();
    expect(serveJson).toEqual({ TCP: {}, Web: {} });
    expect(getAppSetting(state.db, 'sharing.unserveOwed')).toBeUndefined();
  });

  it('keeps the old port owed when a port change follows a failed unserve', async () => {
    const service = make();
    await service.requestCertificate();
    await service.set({ enabled: true, port: PORT });
    failUnserve = true;
    await service.set({ enabled: true, port: PORT + 2 });
    expect(getAppSetting(state.db, 'sharing.unserveOwed')).toEqual([PORT]);
  });

  it('restores a lost mapping when Share is pressed again', async () => {
    const service = make();
    await service.requestCertificate();
    await service.set({ enabled: true, port: PORT });
    serveJson = {};
    const again = await service.set({ enabled: true, port: PORT });
    expect(again.state).toBe('ready');
    expect(serveJson).toEqual(SHARED);
    expect(listenCalls).toBe(1);
  });

  it('publishes the sharing state when the Tailscale CLI goes away while shared', async () => {
    const service = make();
    await service.requestCertificate();
    await service.set({ enabled: true, port: PORT });
    const before = sharingStates.length;

    cliPath = null;
    clock.advance(60_000); // one monitor tick
    await vi.waitFor(
      () => {
        expect(sharingStates.slice(before)).toEqual([SharingState.Paused]);
      },
      { timeout: 20_000 },
    );
    expect(service.status().steps).toEqual([]);
    // Pages answer when the share does, though neither listener has closed.
    expect(service.pagesAllowlists()).toBeNull();
  });

  it('publishes once when the CLI goes away while sharing is paused', async () => {
    const service = make();
    state.write((ctx) => {
      setAppSetting(ctx, 'sharing.enabled', true);
      setAppSetting(ctx, 'sharing.port', PORT);
    });
    // No certificate yet, so start leaves sharing Paused on the certificate step.
    await service.start();
    expect(service.status().state).toBe(SharingState.Paused);
    const before = sharingStates.length;

    cliPath = null;
    clock.advance(60_000); // one monitor tick
    await vi.waitFor(
      () => {
        expect(sharingStates.slice(before)).toEqual([SharingState.Paused]);
      },
      { timeout: 20_000 },
    );
    expect(service.status().steps).toEqual([]);
  });

  it('stays reachable when the pages port is held, and takes the port once it is free', async () => {
    const service = make();
    await service.requestCertificate();
    pagesHolder = 'node';

    const shared = await service.set({ enabled: true, port: PORT });
    expect(shared.state).toBe(SharingState.Ready);
    expect(shared.pages.error).toBe(`Port ${String(PAGES_PORT)} is held by node`);
    expect(service.pagesUrl()).toBeNull();
    expect(serveJson).toEqual(TENDB_SERVE);

    pagesHolder = null;
    const again = await service.set({ enabled: true, port: PORT });
    expect(again.pages.error).toBeNull();
    expect(service.pagesUrl()).toBe(`https://${FQDN}:${String(PAGES_PORT)}`);
    expect(serveJson).toEqual(SHARED);
    // The share itself was never closed to do it.
    expect(order).toEqual([]);
  });

  it.each([
    ['shaped like its own', served(PAGES_PORT)],
    // Tailscale may keep a mapping under the name this Mac had before; `serve` would write over it.
    [
      'under another name',
      { ...served(PAGES_PORT), Web: { [`old.ts.net:${String(PAGES_PORT)}`]: {} } },
    ],
  ])('leaves a mapping it did not make on the pages port, even one %s', async (_what, theirs) => {
    serveJson = theirs;
    const service = make();
    await service.requestCertificate();
    const shared = await service.set({ enabled: true, port: PORT });
    expect(shared.state).toBe(SharingState.Ready);
    expect(shared.pages.error).toMatch(/already served/);

    await service.set({ enabled: false });
    expect(serveJson).toEqual(theirs);
    expect(order).not.toContain('unserve pages');
  });

  it('takes back its own pages mapping after it was killed while sharing', async () => {
    const killed = make();
    await killed.requestCertificate();
    await killed.set({ enabled: true, port: PORT });

    const next = make();
    await next.start();
    expect(next.status().pages.error).toBeNull();
    await next.stop();
    expect(serveJson).toEqual({ TCP: {}, Web: {} });
  });

  it('removes a pages mapping left by a Stop that could not record it', async () => {
    serveJson = served(PAGES_PORT);
    state.write((ctx) => {
      setAppSetting(ctx, 'sharing.pagesMapped', PAGES_PORT);
    });
    await make().start();
    expect(serveJson).toEqual({ TCP: {}, Web: {} });
  });

  it('keeps the phone in when Tailscale can’t be read as the pages port moves', async () => {
    const service = make();
    await service.requestCertificate();
    await service.set({ enabled: true, port: PORT });
    failReadsAfterUnserve = 2;
    const moved = await service.set({ enabled: true, pagesPort: PAGES_PORT + 1 });
    expect(moved.state).toBe(SharingState.Ready);
    expect(service.allowlists()).not.toBeNull();
  });

  it('moves the pages port without closing the share', async () => {
    const service = make();
    await service.requestCertificate();
    await service.set({ enabled: true, port: PORT });

    const moved = await service.set({ enabled: true, pagesPort: PAGES_PORT + 1 });
    expect(moved.pages).toMatchObject({ port: PAGES_PORT + 1, error: null });
    expect(serveJson).toEqual(together(TENDB_SERVE, served(PAGES_PORT + 1)));
    expect(order).toEqual(['unserve pages', 'close pages']);

    await expect(service.set({ enabled: true, pagesPort: PORT })).rejects.toThrow(/shared on/);
    await expect(service.set({ enabled: true, port: PAGES_PORT + 1 })).rejects.toThrow(/pages use/);
  });
});
