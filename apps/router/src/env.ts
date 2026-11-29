import { z } from 'zod';
import type { Install } from './install';

/** The Worker's bindings, as `wrangler.jsonc` and `wrangler secret` set them. */
export interface Env {
  INSTALL: DurableObjectNamespace<Install>;
  LABEL_KEY: string;
  SESSION_KEY: string;
  SETUP_KEY: string;
  CF_API_TOKEN: string;
  DOMAIN: string;
  CF_ACCOUNT_ID: string;
  CF_ZONE_ID: string;
  CONTROL_HOST: string;
  PUBLIC_SCHEME: string;
  PUBLIC_PORT: string;
}

const HostName = z
  .string()
  .max(253)
  .regex(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/);
const Secret = z.string().min(32).max(512);

const Bindings = z.object({
  DOMAIN: HostName.min(1),
  CF_ACCOUNT_ID: z.string().regex(/^[0-9a-f]{32}$/),
  CF_ZONE_ID: z.string().regex(/^[0-9a-f]{32}$/),
  // An empty variable takes its default, as `wrangler.jsonc` leaves them.
  CONTROL_HOST: z.union([HostName, z.literal('')]),
  PUBLIC_SCHEME: z.enum(['https', 'http', '']),
  PUBLIC_PORT: z.string().regex(/^(?:[1-9][0-9]{0,4})?$/),
  LABEL_KEY: Secret,
  SESSION_KEY: Secret,
  SETUP_KEY: Secret,
  CF_API_TOKEN: z.string().min(1).max(512),
});

export interface RouterConfig {
  domain: string;
  controlHost: string;
  scheme: 'https' | 'http';
  /** Empty for the scheme's own port. */
  port: string;
  accountId: string;
  zoneId: string;
  labelKey: string;
  sessionKey: string;
  setupKey: string;
  cfApiToken: string;
}

const parsed = new WeakMap<Env, RouterConfig | null>();

/** The bindings, checked once per isolate; null when one is missing or malformed. */
export function readConfig(env: Env): RouterConfig | null {
  const known = parsed.get(env);
  if (known !== undefined) return known;
  const result = Bindings.safeParse(env);
  const config = result.success
    ? {
        domain: result.data.DOMAIN,
        controlHost: result.data.CONTROL_HOST || `control.${result.data.DOMAIN}`,
        scheme: result.data.PUBLIC_SCHEME || 'https',
        port: result.data.PUBLIC_PORT,
        accountId: result.data.CF_ACCOUNT_ID,
        zoneId: result.data.CF_ZONE_ID,
        labelKey: result.data.LABEL_KEY,
        sessionKey: result.data.SESSION_KEY,
        setupKey: result.data.SETUP_KEY,
        cfApiToken: result.data.CF_API_TOKEN,
      }
    : null;
  parsed.set(env, config);
  return config;
}

/** The public origin of one of the router's hosts: every origin the Worker builds or checks. */
export function originOf(config: RouterConfig, host: string): string {
  return `${config.scheme}://${host}${config.port === '' ? '' : `:${config.port}`}`;
}

export function shellHost(config: RouterConfig, label: string): string {
  return `${label}.${config.domain}`;
}

export function appHost(config: RouterConfig, label: string): string {
  return `app-${label}.${config.domain}`;
}
