import { ReviewInstallId } from '@10db/contracts';
import { deleteAppSetting, getAppSetting, setAppSetting } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';

const KEY_ADDRESS = 'review.address';
const KEY_INSTALL = 'review.install';
const KEY_DOMAIN = 'review.domain';
const KEY_TUNNEL_HOSTNAME = 'review.tunnelHostname';
const KEYS = [KEY_ADDRESS, KEY_INSTALL, KEY_DOMAIN, KEY_TUNNEL_HOSTNAME] as const;

const Text = z.string().min(1).max(2_048);

/** The router this Mac is connected to. Its three secrets are in the Keychain, never here. */
export interface RouterSettingsValue {
  /** The router's origin, as Connect kept it. */
  readonly address: string;
  readonly install: ReviewInstallId;
  readonly domain: string;
  /** The tunnel's public name, so a Disconnect that can't reach the router can say what is left. */
  readonly tunnelHostname: string;
}

/** The connection's `review.*` keys in `app_settings`; one unreadable key reads as no connection. */
export interface RouterSettings {
  read(): RouterSettingsValue | null;
  /** All four keys in one write. */
  save(value: RouterSettingsValue): void;
  clear(): void;
}

export function createRouterSettings(state: StateStore): RouterSettings {
  return {
    read() {
      const address = Text.safeParse(getAppSetting(state.db, KEY_ADDRESS));
      const install = ReviewInstallId.safeParse(getAppSetting(state.db, KEY_INSTALL));
      const domain = Text.safeParse(getAppSetting(state.db, KEY_DOMAIN));
      const hostname = Text.safeParse(getAppSetting(state.db, KEY_TUNNEL_HOSTNAME));
      if (!address.success || !install.success || !domain.success || !hostname.success) return null;
      return {
        address: address.data,
        install: install.data,
        domain: domain.data,
        tunnelHostname: hostname.data,
      };
    },
    save(value) {
      state.write((ctx) => {
        setAppSetting(ctx, KEY_ADDRESS, value.address);
        setAppSetting(ctx, KEY_INSTALL, value.install);
        setAppSetting(ctx, KEY_DOMAIN, value.domain);
        setAppSetting(ctx, KEY_TUNNEL_HOSTNAME, value.tunnelHostname);
      });
    },
    clear() {
      state.write((ctx) => {
        for (const key of KEYS) deleteAppSetting(ctx, key);
      });
    },
  };
}
