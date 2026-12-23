import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';

// Cloudflare's API for the stand-in, from memory: the calls the router makes for an install's tunnel, its
// ingress, its DNS name and its token, and the token probe. It records each tunnel's ingress, so a fetch
// of the tunnel's name can go where the ingress says.

export interface StandinTunnel {
  id: string;
  name: string;
  token: string;
  /** Hostname to service (`unix:<path>`, `http_status:404`), as the last PUT of its configuration set. */
  ingress: Map<string, string>;
}

export interface CloudflareStandin {
  accountId: string;
  zoneId: string;
  tunnels: Map<string, StandinTunnel>;
  /** DNS records by id: name and content. */
  records: Map<string, { name: string; content: string }>;
  handle(request: Request): Promise<Response>;
}

function envelope(status: number, result: unknown): Response {
  const success = status < 400;
  return Response.json(
    {
      success,
      errors: success ? [] : [{ code: status, message: 'stand-in refusal' }],
      messages: [],
      result,
    },
    { status },
  );
}

const NewTunnel = z.object({ name: z.string(), config_src: z.string() });
const NewRecord = z.object({
  type: z.string(),
  name: z.string(),
  content: z.string(),
  proxied: z.boolean(),
});
const Configuration = z.object({
  config: z.object({
    ingress: z.array(z.object({ hostname: z.string().optional(), service: z.string() })),
  }),
});

export function createCloudflareStandin(): CloudflareStandin {
  const accountId = randomBytes(16).toString('hex');
  const zoneId = randomBytes(16).toString('hex');
  const tunnels = new Map<string, StandinTunnel>();
  const records = new Map<string, { name: string; content: string }>();
  const account = `/client/v4/accounts/${accountId}`;
  const zone = `/client/v4/zones/${zoneId}`;

  async function handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const route = `${request.method} ${path}`;
    const tunnelPath = new RegExp(`^${account}/cfd_tunnel/([0-9a-f-]{36})(/[a-z]+)?$`).exec(path);
    const recordPath = new RegExp(`^${zone}/dns_records/([0-9a-f]{32})$`).exec(path);
    if (route === `POST ${account}/cfd_tunnel`) {
      const body = NewTunnel.parse(await request.json());
      if (body.config_src !== 'cloudflare') return envelope(400, null);
      const tunnel: StandinTunnel = {
        id: randomUUID(),
        name: body.name,
        token: randomBytes(48).toString('base64'),
        ingress: new Map(),
      };
      tunnels.set(tunnel.id, tunnel);
      return envelope(200, { id: tunnel.id, name: tunnel.name, token: tunnel.token });
    }
    if (route === `GET ${account}/cfd_tunnel`) return envelope(200, [...tunnels.values()]);
    if (route === `GET ${zone}/dns_records`) return envelope(200, [...records.values()]);
    // Cloudflare lists no Workers to a token scoped to tunnels and DNS, rather than refusing it.
    if (route === `GET ${account}/workers/scripts`) return envelope(200, []);
    if (route === `POST ${zone}/dns_records`) {
      const body = NewRecord.parse(await request.json());
      if (body.type !== 'CNAME' || !body.proxied) return envelope(400, null);
      const id = randomBytes(16).toString('hex');
      records.set(id, { name: body.name, content: body.content });
      return envelope(200, { id, ...body });
    }
    if (recordPath !== null && request.method === 'DELETE') {
      const id = recordPath[1] ?? '';
      return records.delete(id) ? envelope(200, { id }) : envelope(404, null);
    }
    if (tunnelPath !== null) {
      const tunnel = tunnels.get(tunnelPath[1] ?? '');
      if (tunnel === undefined) return envelope(404, null);
      const rest = tunnelPath[2] ?? '';
      if (request.method === 'PUT' && rest === '/configurations') {
        const body = Configuration.parse(await request.json());
        tunnel.ingress = new Map(
          body.config.ingress.flatMap((rule) =>
            rule.hostname === undefined ? [] : [[rule.hostname, rule.service] as const],
          ),
        );
        return envelope(200, { tunnel_id: tunnel.id });
      }
      if (request.method === 'GET' && rest === '/token') return envelope(200, tunnel.token);
      if (request.method === 'DELETE' && rest === '/connections') return envelope(200, null);
      if (request.method === 'DELETE' && rest === '') {
        tunnels.delete(tunnel.id);
        return envelope(200, { id: tunnel.id });
      }
    }
    return envelope(404, null);
  }

  return { accountId, zoneId, tunnels, records, handle };
}
