import { z } from 'zod';
import type { ReviewInstallId } from '@10db/contracts';
import type { RouterConfig } from './env';

// The Worker's calls to Cloudflare's API, under its own token (tunnels and the preview zone's DNS): an
// install's tunnel, its one-rule ingress, its DNS name and its token, and their deletion. Shapes from
// Cloudflare's docs ("Create a tunnel (API)", "Get started" for the ingress and the CNAME, "Tunnel tokens").

const API = 'https://api.cloudflare.com/client/v4';

export class CloudflareApiError extends Error {
  override readonly name = 'CloudflareApiError';
  /** The status Cloudflare answered; null when no answer came. */
  readonly status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.status = status;
  }
}

function answered(step: string, status: number, detail: string): CloudflareApiError {
  return new CloudflareApiError(
    `${step} answered ${String(status)}${detail === '' ? '' : `: ${detail}`}`,
    status,
  );
}

/** Any failure as a `CloudflareApiError`, so every caller can report it. */
export function asCloudflareApiError(error: unknown): CloudflareApiError {
  if (error instanceof CloudflareApiError) return error;
  return new CloudflareApiError(error instanceof Error ? error.message : String(error), null);
}

/** A failure whose undo failed too: it names what is left in the account for the builder to delete. */
export function leftBehind(
  failure: string,
  undo: unknown,
  made: { tunnelId: string | null; dnsRecordId: string | null },
): CloudflareApiError {
  const left = [
    made.tunnelId === null ? null : `tunnel ${made.tunnelId}`,
    made.dnsRecordId === null ? null : `DNS record ${made.dnsRecordId}`,
  ].filter((part) => part !== null);
  return new CloudflareApiError(
    `${failure}; undoing it failed (${asCloudflareApiError(undo).message}), so ${left.join(' and ')} ${left.length === 1 ? 'is' : 'are'} left in the account`,
    null,
  );
}

const Envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
  result: z.unknown(),
});

async function call<T>(
  config: RouterConfig,
  step: string,
  method: string,
  path: string,
  result: z.ZodType<T>,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${config.cfApiToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw new CloudflareApiError(
      `${step} got no answer: ${asCloudflareApiError(error).message}`.slice(0, 300),
      null,
    );
  }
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
    throw answered(step, response.status, detail.slice(0, 300));
  }
  const parsed = result.safeParse(envelope.result);
  if (!parsed.success) throw answered(step, response.status, 'an answer of an unknown shape');
  return parsed.data;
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
    const tunnel = await call(config, 'create the tunnel', 'POST', account, Created, {
      name: `10db-${input.install}`,
      config_src: 'cloudflare',
    });
    tunnelId = tunnel.id;
    await call(
      config,
      'set the ingress',
      'PUT',
      `${account}/${tunnelId}/configurations`,
      z.unknown(),
      {
        config: {
          ingress: [
            { hostname: input.hostname, service: `unix:${input.doorSocket}`, originRequest: {} },
            { service: 'http_status:404' },
          ],
        },
      },
    );
    const record = await call(
      config,
      'add the DNS name',
      'POST',
      `/zones/${config.zoneId}/dns_records`,
      Created,
      {
        type: 'CNAME',
        name: input.hostname,
        content: `${tunnelId}.cfargotunnel.com`,
        proxied: true,
        comment: `10db review install ${input.install}`,
      },
    );
    dnsRecordId = record.id;
    const token = await call(
      config,
      'read the token',
      'GET',
      `${account}/${tunnelId}/token`,
      z.string().min(1),
    );
    return { tunnelId, dnsRecordId, token };
  } catch (error) {
    const failure = asCloudflareApiError(error);
    const made = { tunnelId, dnsRecordId };
    try {
      await deleteInstallTunnel(config, made);
    } catch (undo) {
      throw leftBehind(failure.message, undo, made);
    }
    throw failure;
  }
}

/**
 * Deletes the DNS name and the tunnel; a part already gone, or never made, is skipped. Any other
 * failure, no answer included, throws, so the caller keeps the ids.
 */
export async function deleteInstallTunnel(
  config: RouterConfig,
  made: { tunnelId: string | null; dnsRecordId: string | null },
): Promise<void> {
  const failures: CloudflareApiError[] = [];
  const attempt = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      const failure = asCloudflareApiError(error);
      if (failure.status !== 404) failures.push(failure);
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
        z.unknown(),
      ),
    );
  }
  if (tunnelId !== null) {
    const tunnel = `/accounts/${config.accountId}/cfd_tunnel/${tunnelId}`;
    // A tunnel with a connector still up is deleted once its connections are cleared.
    await attempt(() =>
      call(config, 'clear the connections', 'DELETE', `${tunnel}/connections`, z.unknown()),
    );
    await attempt(() => call(config, 'delete the tunnel', 'DELETE', tunnel, z.unknown()));
  }
  const [first] = failures;
  if (first !== undefined) throw first;
}

export interface TokenProbe {
  tunnels: boolean;
  dns: boolean;
  /** The token can see a Worker, which a tunnels-and-DNS token can't: it is wider than it needs. */
  seesWorkers: boolean;
}

/**
 * Three reads. A refused tunnel or DNS list names the missing policy. Any token of the account may list the Workers,
 * but one without a Workers policy gets an empty list; this router is a Worker, so a token that has one sees it.
 */
export async function probeToken(config: RouterConfig): Promise<TokenProbe> {
  const lists = async (step: string, path: string) => {
    try {
      return await call(config, step, 'GET', path, z.array(z.unknown()));
    } catch {
      return null;
    }
  };
  const [tunnels, dns, workers] = await Promise.all([
    lists(
      'list the tunnels',
      `/accounts/${config.accountId}/cfd_tunnel?per_page=1&is_deleted=false`,
    ),
    lists('list the DNS records', `/zones/${config.zoneId}/dns_records?per_page=1`),
    lists('list the Workers', `/accounts/${config.accountId}/workers/scripts`),
  ]);
  return {
    tunnels: tunnels !== null,
    dns: dns !== null,
    seesWorkers: (workers?.length ?? 0) > 0,
  };
}
