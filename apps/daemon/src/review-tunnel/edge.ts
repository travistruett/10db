import { resolve4 } from 'node:dns/promises';

/** A name's IPv4 addresses. */
export type EdgeLookup = (host: string) => Promise<readonly string[]>;

/** `node:dns`, IPv4 only: the tunnel runs with `--edge-ip-version 4`. */
export const dnsLookup: EdgeLookup = (host) => resolve4(host);

/**
 * The two regions `cloudflared` dials, each with the addresses Cloudflare publishes for it
 * ("Tunnel with firewall", Cloudflare One docs), with a fallback from each list. Port 7844 is open to any host
 * under the profile, so an address off these lists, from a poisoned answer, could aim the tunnel
 * at the home network.
 */
const REGIONS = [
  {
    host: 'region1.v2.argotunnel.com',
    published: ['167', '67', '57', '107', '27', '7', '227', '47', '37', '77'].map(
      (last) => `198.41.192.${last}`,
    ),
    fallback: '198.41.192.7',
  },
  {
    host: 'region2.v2.argotunnel.com',
    published: ['13', '193', '33', '233', '53', '63', '113', '73', '43', '23'].map(
      (last) => `198.41.200.${last}`,
    ),
    fallback: '198.41.200.53',
  },
] as const;

async function oneOf(lookup: EdgeLookup, region: (typeof REGIONS)[number]): Promise<string> {
  let found: readonly string[];
  try {
    found = await lookup(region.host);
  } catch {
    return region.fallback;
  }
  const published: readonly string[] = region.published;
  return found.find((address) => published.includes(address)) ?? region.fallback;
}

/** Two edge addresses, one a region, checked against the published lists; each region's fallback otherwise. */
export async function resolveEdge(lookup: EdgeLookup): Promise<readonly [string, string]> {
  const [first, second] = REGIONS;
  return [await oneOf(lookup, first), await oneOf(lookup, second)];
}
