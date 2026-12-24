import { ConflictError, ConnectReviewRouterBody } from '@10db/contracts';
import { z } from 'zod';
import { callCloudflare, CloudflareCallError } from './cloudflare-call';

// What a signed-in 10db reads in the builder's Cloudflare account to find its review router, and the one thing it
// writes there: the router's setup key.

const API = 'https://api.cloudflare.com/client/v4';
/** The Worker's name, from `apps/router/wrangler.jsonc`. */
const ROUTER = '10db-review-router';
/** The most accounts, and domains of an account, that are read. */
const PAGE = 50;

/** A review router in one of the chosen accounts. */
export interface FoundRouter {
  readonly accountId: string;
  readonly domain: string;
  /** Its control address, as `ConnectReviewRouterBody` takes it. */
  readonly address: string;
}

export interface AccountScan {
  /** The chosen accounts' names. */
  readonly accounts: readonly string[];
  /** Their active domains. */
  readonly domains: readonly string[];
  readonly routers: readonly FoundRouter[];
}

const Accounts = z.object({
  result: z.array(z.object({ id: z.string().regex(/^[0-9a-f]{32}$/), name: z.string().max(200) })),
});
const Zones = z.object({
  result: z.array(z.object({ name: z.string().max(253), status: z.string() })),
});
const Settings = z.object({
  result: z.object({
    bindings: z.array(
      z.object({ name: z.string(), type: z.string(), text: z.string().max(2_048).optional() }),
    ),
  }),
});
type Bindings = z.infer<typeof Settings>['result']['bindings'];

const isUnder = (host: string, domain: string): boolean =>
  host === domain || host.endsWith(`.${domain}`);

/** The Worker's domain and control address when its bindings are the router's; null for another Worker. */
function routerOf(bindings: Bindings): { domain: string; address: string } | null {
  const has = (name: string, type: string): boolean =>
    bindings.some((b) => b.name === name && b.type === type);
  const text = (name: string): string =>
    bindings.find((b) => b.name === name && b.type === 'plain_text')?.text ?? '';
  const domain = text('DOMAIN');
  if (
    domain === '' ||
    !has('INSTALL', 'durable_object_namespace') ||
    !has('SETUP_KEY', 'secret_text')
  )
    return null;
  // Built as the router builds it (`apps/router/src/env.ts`), each empty variable taking its default.
  const host = text('CONTROL_HOST') || `control.${domain}`;
  const port = text('PUBLIC_PORT');
  const address = ConnectReviewRouterBody.shape.address.safeParse(
    `${text('PUBLIC_SCHEME') || 'https'}://${host}${port === '' ? '' : `:${port}`}`,
  );
  if (!address.success || !isUnder(new URL(address.data).hostname, domain))
    throw new ConflictError(
      "10db found your link service, but its settings name an address 10db can't use. Set it up again with the written steps.",
    );
  return { domain, address: address.data };
}

/** Reads the chosen accounts for a review router. The setup key goes only to a domain the same account holds. */
export async function findRouters(
  fetchFn: typeof fetch,
  token: string,
  signal: AbortSignal,
): Promise<AccountScan> {
  const read = <T>(what: string, schema: z.ZodType<T>, path: string): Promise<T> =>
    callCloudflare(
      fetchFn,
      what,
      schema,
      new URL(`${API}${path}`),
      { method: 'GET', headers: { authorization: `Bearer ${token}` } },
      signal,
    );

  const accounts = (
    await read('list your accounts', Accounts, `/accounts?per_page=${String(PAGE)}`)
  ).result;
  if (accounts.length >= PAGE)
    throw new ConflictError(
      'That sign-in covers too many accounts to look through. Connect again and tick only the one you use for review links.',
    );
  const domains: string[] = [];
  const routers: FoundRouter[] = [];
  for (const account of accounts) {
    const zones = (
      await read(
        'list your web addresses',
        Zones,
        `/zones?account.id=${account.id}&status=active&per_page=${String(PAGE)}`,
      )
    ).result.filter((zone) => zone.status === 'active');
    domains.push(...zones.map((zone) => zone.name));
    let bindings: Bindings;
    try {
      bindings = (
        await read(
          'read your link service',
          Settings,
          `/accounts/${account.id}/workers/scripts/${ROUTER}/settings`,
        )
      ).result.bindings;
    } catch (error) {
      if (error instanceof CloudflareCallError && error.status === 404) continue;
      throw error;
    }
    const router = routerOf(bindings);
    if (router === null) continue;
    if (!zones.some((zone) => isUnder(router.domain, zone.name)))
      throw new ConflictError(
        zones.length >= PAGE
          ? 'This account has too many web addresses for 10db to look through. Use an account just for review links.'
          : `10db found your link service, but its web address ${router.domain} isn't active in this Cloudflare account. Check it on Cloudflare, then try again.`,
      );
    routers.push({ accountId: account.id, ...router });
  }
  return { accounts: accounts.map((account) => account.name), domains, routers };
}

/** Puts a new setup key on the router. Macs already connected use their own tokens and don't notice. */
export async function putSetupKey(
  fetchFn: typeof fetch,
  token: string,
  router: FoundRouter,
  setupKey: string,
): Promise<void> {
  await callCloudflare(
    fetchFn,
    'set a new key on your link service',
    z.object({ success: z.literal(true) }),
    new URL(`${API}/accounts/${router.accountId}/workers/scripts/${ROUTER}/secrets`),
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'SETUP_KEY', text: setupKey, type: 'secret_text' }),
    },
  );
}
