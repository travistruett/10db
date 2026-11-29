import { z } from 'zod';
import type { ReviewInstallId } from '@10db/contracts';
import type { RouterConfig } from './env';

// The Worker's calls to Cloudflare's API, under its own token (tunnels and the preview zone's DNS): an
// install's tunnel, its one-rule ingress, its DNS name and its token, and their deletion. Shapes from
// Cloudflare's docs ("Create a tunnel (API)", "Get started" for the ingress and the CNAME, "Tunnel tokens").

const API = 'https://api.cloudflare.com/client/v4';

export class CloudflareApiError extends Error {
  override readonly name = 'CloudflareApiError';
  readonly status: number;
  constructor(step: string, status: number, detail: string) {
    super(`${step} answered ${String(status)}${detail === '' ? '' : `: ${detail}`}`);
    this.status = status;
  }
}

const Envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
  result: z.unknown(),
});

async function call(
  config: RouterConfig,
  step: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${config.cfApiToken}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let envelope: z.infer<typeof Envelope> | null;
  try {
    const parsed = Envelope.safeParse(await response.json());
    envelope = parsed.success ? parsed.data : null;
  } catch {
    envelope = null;
  }
  if (!response.ok || !envelope?.success) {
    const detail = (envelope?.errors ?? [])
      .map((error) => `${String(error.code)} ${error.message}`)
      .join('; ');
    throw new CloudflareApiError(step, response.status, detail.slice(0, 300));
  }
  return envelope.result;
}

const Created = z.object({ id: z.string().min(1) });

export interface InstallTunnel {
  tunnelId: string;
  dnsRecordId: string;
  token: string;
}

/**
 * Makes the install's tunnel, its ingress (the door's socket for its own name, then 404) and its proxied
 * CNAME, then reads its token. Any failure deletes what was made before it throws.
 */
export async function createInstallTunnel(
  config: RouterConfig,
  input: { install: ReviewInstallId; hostname: string; doorSocket: string },
): Promise<InstallTunnel> {
  const account = `/accounts/${config.accountId}/cfd_tunnel`;
  let tunnelId: string | null = null;
  let dnsRecordId: string | null = null;
  try {
    const tunnel = Created.parse(
      await call(config, 'create the tunnel', 'POST', account, {
        name: `10db-${input.install}`,
        config_src: 'cloudflare',
      }),
    );
    tunnelId = tunnel.id;
    await call(config, 'set the ingress', 'PUT', `${account}/${tunnelId}/configurations`, {
      config: {
        ingress: [
          { hostname: input.hostname, service: `unix:${input.doorSocket}`, originRequest: {} },
          { service: 'http_status:404' },
        ],
      },
    });
    const record = Created.parse(
      await call(config, 'add the DNS name', 'POST', `/zones/${config.zoneId}/dns_records`, {
        type: 'CNAME',
        name: input.hostname,
        content: `${tunnelId}.cfargotunnel.com`,
        proxied: true,
        comment: `10db review install ${input.install}`,
      }),
    );
    dnsRecordId = record.id;
    const token = z
      .string()
      .min(1)
      .parse(await call(config, 'read the token', 'GET', `${account}/${tunnelId}/token`));
    return { tunnelId, dnsRecordId, token };
  } catch (error) {
    await deleteInstallTunnel(config, { tunnelId, dnsRecordId });
    throw error;
  }
}

/** Deletes the DNS name and the tunnel; a part already gone, or never made, is skipped. */
export async function deleteInstallTunnel(
  config: RouterConfig,
  made: { tunnelId: string | null; dnsRecordId: string | null },
): Promise<void> {
  const failures: CloudflareApiError[] = [];
  const attempt = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status !== 404) failures.push(error);
    }
  };
  const { tunnelId, dnsRecordId } = made;
  if (dnsRecordId !== null) {
    await attempt(() =>
      call(
        config,
        'delete the DNS name',
        'DELETE',
        `/zones/${config.zoneId}/dns_records/${dnsRecordId}`,
      ),
    );
  }
  if (tunnelId !== null) {
    const tunnel = `/accounts/${config.accountId}/cfd_tunnel/${tunnelId}`;
    // A tunnel with a connector still up is deleted once its connections are cleared.
    await attempt(() => call(config, 'clear the connections', 'DELETE', `${tunnel}/connections`));
    await attempt(() => call(config, 'delete the tunnel', 'DELETE', tunnel));
  }
  const [first] = failures;
  if (first !== undefined) throw first;
}

export interface TokenProbe {
  tunnels: boolean;
  dns: boolean;
  /** The token can read Workers scripts, which a tunnels-and-DNS token can't: it is wider than it needs. */
  wide: boolean;
}

/** Three reads: a refused tunnel or DNS list names the missing policy; a Workers read means too wide. */
export async function probeToken(config: RouterConfig): Promise<TokenProbe> {
  const reads = async (step: string, path: string) => {
    try {
      await call(config, step, 'GET', path);
      return true;
    } catch {
      return false;
    }
  };
  const [tunnels, dns, wide] = await Promise.all([
    reads(
      'list the tunnels',
      `/accounts/${config.accountId}/cfd_tunnel?per_page=1&is_deleted=false`,
    ),
    reads('list the DNS records', `/zones/${config.zoneId}/dns_records?per_page=1`),
    reads('list the Workers', `/accounts/${config.accountId}/workers/scripts`),
  ]);
  return { tunnels, dns, wide };
}
