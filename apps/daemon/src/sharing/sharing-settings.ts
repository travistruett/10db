import { createHash } from 'node:crypto';
import { PAGES_PORT_DEFAULT, SHARE_PORT_DEFAULT } from '@10db/contracts';
import { deleteAppSetting, getAppSetting, readAppSetting, setAppSetting } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';

const KEY_ENABLED = 'sharing.enabled';
const KEY_PORT = 'sharing.port';
const KEY_PAGES_PORT = 'sharing.pagesPort';
/** The port 10db itself mapped for pages, kept until it is unserved. */
const KEY_PAGES_MAPPED = 'sharing.pagesMapped';
const KEY_CERTIFICATE_FOR = 'sharing.certificateFor';
/** Keep-awake holds the Mac awake while this and `sharing.enabled` are both on. */
const KEY_STAY_REACHABLE = 'sharing.stayReachable';
/** The port whose mapping a failed unserve left behind; start and the monitor retry it. */
const KEY_UNSERVE_OWED = 'sharing.unserveOwed';

const EnabledSetting = z.boolean();
const PortSetting = z.int().min(1024).max(65535);
const HashSetting = z.string();
const OwedSetting = z.array(PortSetting);

/** The hash `sharing.certificateFor` stores in place of the name, so the name is never written. */
export function hashOf(fqdn: string): string {
  return createHash('sha256').update(fqdn).digest('hex');
}

/** What sharing keeps in `app_settings`; an unreadable value reads as its default. */
export interface SharingSettings {
  enabled(): boolean;
  setEnabled(enabled: boolean): void;
  port(): number;
  /** Turns sharing on at `port`: both keys in one write. */
  enable(port: number): void;
  /** The port a project's own app is shown on. */
  pagesPort(): number;
  setPagesPort(port: number): void;
  /** The pages port 10db has mapped in Tailscale serve; null when it has none. */
  pagesMapped(): number | null;
  /** Records the port about to be mapped; one recorded before it, whose removal was never recorded, is then owed. */
  setPagesMapped(port: number): void;
  /** The pages port is no longer mapped by 10db, or its removal is owed: one write, so neither is ever lost. */
  endPagesMapped(port: number, end: { readonly owed: boolean }): void;
  unserveOwed(): number[];
  writeUnserveOwed(ports: readonly number[]): void;
  /** True when the builder pressed Get Certificate for `fqdn`. */
  certificateRequestedFor(fqdn: string): boolean;
  requestCertificateFor(fqdn: string): void;
  stayReachable(): boolean;
  setStayReachable(on: boolean): void;
}

export function createSharingSettings(state: StateStore): SharingSettings {
  const unserveOwed = (): number[] => readAppSetting(state.db, KEY_UNSERVE_OWED, OwedSetting, []);
  const pagesMapped = (): number | null =>
    readAppSetting(state.db, KEY_PAGES_MAPPED, PortSetting.nullable(), null);
  return {
    enabled() {
      const parsed = EnabledSetting.safeParse(getAppSetting(state.db, KEY_ENABLED));
      return parsed.success && parsed.data;
    },
    setEnabled(enabled) {
      state.write((ctx) => {
        setAppSetting(ctx, KEY_ENABLED, enabled);
      });
    },
    port() {
      return readAppSetting(state.db, KEY_PORT, PortSetting, SHARE_PORT_DEFAULT);
    },
    enable(port) {
      state.write((ctx) => {
        setAppSetting(ctx, KEY_ENABLED, true);
        setAppSetting(ctx, KEY_PORT, port);
      });
    },
    pagesPort() {
      return readAppSetting(state.db, KEY_PAGES_PORT, PortSetting, PAGES_PORT_DEFAULT);
    },
    setPagesPort(port) {
      state.write((ctx) => {
        setAppSetting(ctx, KEY_PAGES_PORT, port);
      });
    },
    pagesMapped,
    setPagesMapped(port) {
      const before = pagesMapped();
      const owed =
        before === null || before === port ? null : [...new Set([...unserveOwed(), before])];
      state.write((ctx) => {
        setAppSetting(ctx, KEY_PAGES_MAPPED, port);
        if (owed !== null) setAppSetting(ctx, KEY_UNSERVE_OWED, owed);
      });
    },
    endPagesMapped(port, { owed }) {
      const ports = [...new Set([...unserveOwed(), port])];
      state.write((ctx) => {
        deleteAppSetting(ctx, KEY_PAGES_MAPPED);
        if (owed) setAppSetting(ctx, KEY_UNSERVE_OWED, ports);
      });
    },
    unserveOwed,
    writeUnserveOwed(ports) {
      state.write((ctx) => {
        if (ports.length === 0) deleteAppSetting(ctx, KEY_UNSERVE_OWED);
        else setAppSetting(ctx, KEY_UNSERVE_OWED, [...ports]);
      });
    },
    certificateRequestedFor(fqdn) {
      const parsed = HashSetting.safeParse(getAppSetting(state.db, KEY_CERTIFICATE_FOR));
      return parsed.success && parsed.data === hashOf(fqdn);
    },
    requestCertificateFor(fqdn) {
      state.write((ctx) => {
        setAppSetting(ctx, KEY_CERTIFICATE_FOR, hashOf(fqdn));
      });
    },
    stayReachable() {
      const parsed = EnabledSetting.safeParse(getAppSetting(state.db, KEY_STAY_REACHABLE));
      return parsed.success && parsed.data;
    },
    setStayReachable(on) {
      state.write((ctx) => {
        setAppSetting(ctx, KEY_STAY_REACHABLE, on);
      });
    },
  };
}
