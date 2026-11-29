import { DevicePlatform, PairResponse, SHARE_PORT_DEFAULT } from '@10db/contracts';
import {
  createAnonymousDaemonClient,
  createDaemonClient,
  DaemonRequestError,
  readJson,
} from '../daemon/client';
import type { HostRef } from '../daemon/connection';
import { HostCommandError, saveHost } from './host-store';

const TAILNET_SUFFIX = '.ts.net';
const HTTPS = 'https://';

/** An address `parseHostAddress` refused, handed to `pairWithHost`. */
class HostAddressError extends Error {
  override readonly name = 'HostAddressError';
}

/** The tailnet name a typed address names, lower-cased; null when it is not one. */
function tailnetName(name: string): string | null {
  const lower = name.toLowerCase();
  const label = lower.slice(0, -TAILNET_SUFFIX.length);
  if (!lower.endsWith(TAILNET_SUFFIX) || label === '' || label.endsWith('.')) return null;
  return /^[a-z0-9.-]+$/.test(lower) ? lower : null;
}

/**
 * "studio.tail1a2b.ts.net", the same with ":4319", or the pairing link pasted whole (its code comes along). Any
 * other port is null, as is a name off the tailnet. The authority is split by hand, since `URL` drops a port of
 * 443, which must be refused.
 */
export function parseHostAddress(typed: string): { url: string; code: string | null } | null {
  const text = typed.trim();
  const linked = text.toLowerCase().startsWith(HTTPS);
  if (!linked && text.includes('://')) return null;
  const rest = linked ? text.slice(HTTPS.length) : text;
  const end = rest.search(/[/?#]/);
  const authority = end === -1 ? rest : rest.slice(0, end);
  const tail = end === -1 ? '' : rest.slice(end);
  if (authority.includes('@')) return null;
  const colon = authority.lastIndexOf(':');
  const name = colon === -1 ? authority : authority.slice(0, colon);
  if (colon !== -1 && authority.slice(colon + 1) !== String(SHARE_PORT_DEFAULT)) return null;
  const host = tailnetName(name);
  if (host === null) return null;
  const url = `${HTTPS}${host}:${String(SHARE_PORT_DEFAULT)}`;
  if (tail === '' || tail === '/') return { url, code: null };
  // Only the pairing link carries more: `/app/pair#code=<code>`.
  if (!linked || !/^\/app\/pair\/?#/.test(tail)) return null;
  const code = new URLSearchParams(tail.slice(tail.indexOf('#') + 1)).get('code');
  return { url, code: code === null || code === '' ? null : code };
}

/**
 * Pairs this Mac with the host at `address` (a name or url `parseHostAddress` takes) using its code, with no
 * credential: the host names this Mac from its tailnet login. The token goes to the shell, which keeps it in the
 * Keychain and reloads the window onto the host. A refusal saves nothing.
 */
export async function pairWithHost(input: { address: string; code: string }): Promise<HostRef> {
  const parsed = parseHostAddress(input.address);
  if (parsed === null) throw new HostAddressError(input.address);
  const client = createAnonymousDaemonClient(parsed.url);
  const paired = await readJson(
    await client.devices.pair.$post({
      json: { code: input.code, label: 'Mac', platform: DevicePlatform.Macos },
    }),
    PairResponse,
  );
  const host = { name: paired.host.name, url: parsed.url };
  try {
    await saveHost({ ...host, token: paired.token });
  } catch (error) {
    // Nobody holds the new token once the shell refused it: remove its device, so a retry leaves no stray one.
    await createDaemonClient({ url: parsed.url, token: paired.token })
      .devices.me.$delete()
      .catch(() => undefined);
    throw error;
  }
  return host;
}

/** What Add Host and Pair Again say when pairing failed, never a status number. */
export function hostPairingFailureText(error: unknown, name: string): string {
  if (error instanceof HostAddressError)
    return "Type the Mac's tailnet name, like studio.tail1a2b.ts.net. 10db reaches another Mac on port 4319 only.";
  if (error instanceof DaemonRequestError) {
    if (error.status === 401) return `That code didn't work. Make a new one on ${name}.`;
    if (error.status === 429) return 'Too many tries. Wait a minute, then try again.';
    if (error.status < 500) return `That code isn't valid. Type the 8 characters ${name} shows.`;
  }
  // The shell's own words, which never hold a token: the Keychain refused the new key.
  if (error instanceof HostCommandError)
    return `10db couldn't keep the key for ${name}: ${error.message}`;
  // No answer, or the host failed.
  return `Can't reach ${name}. Check Tailscale on both Macs.`;
}
