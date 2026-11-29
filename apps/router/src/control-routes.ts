import {
  CreateInstallBody,
  CreateLinkBody,
  MailAckBody,
  PutDoorKeyBody,
  PutLinkBody,
  PutNoteStatusBody,
  REVIEW_V,
  ReviewInstallId,
  ReviewNoteId,
  ReviewSessionId,
  RouterCheckAnswer,
  RouterCheckBody,
  type CreateInstallAnswer,
} from '@10db/contracts';
import type { z } from 'zod';
import {
  asCloudflareApiError,
  createInstallTunnel,
  deleteInstallTunnel,
  leftBehind,
  type CloudflareApiError,
  type InstallTunnel,
} from './cloudflare-api';
import { sameSecret, sha256Hex } from './digests';
import type { HelloAsk } from './control-answer';
import { doorHello, tunnelHost } from './door-request';
import { randomBase32 } from './encoding';
import type { Env, RouterConfig } from './env';
import type { ControlCall } from './install-control';
import { json, readJsonBody, refusal, type BodyRefusal } from './json-body';
import { checkControlToken, checkLabel, installOf, mintControlToken } from './label';

// `control.<domain>`, the Mac's API. `POST /installs` takes the setup key; every other call takes the
// control token, whose tag is checked here before the install's object is touched. The object then
// compares the token's SHA-256 in constant time.

const CONTROL_BODY_MAX = 256 * 1024;

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
}

function badBody(reason: BodyRefusal): Response {
  switch (reason) {
    case 'content_type':
      return refusal(415, reason);
    case 'too_large':
      return refusal(413, reason);
    case 'malformed':
      return refusal(400, reason);
    case 'version':
      return refusal(400, 'unknown_version');
  }
}

function cloudflareFailure(error: CloudflareApiError): Response {
  return json(502, { v: REVIEW_V, error: 'cloudflare', message: error.message });
}

/** Deletes a made tunnel after a later step failed; an undo that fails is answered with what is left. */
async function undoTunnel(
  config: RouterConfig,
  tunnel: InstallTunnel,
  failure: string,
  answer: Response,
): Promise<Response> {
  try {
    await deleteInstallTunnel(config, tunnel);
    return answer;
  } catch (undo) {
    return cloudflareFailure(leftBehind(failure, undo, tunnel));
  }
}

async function createInstall(request: Request, env: Env, config: RouterConfig): Promise<Response> {
  const key = bearer(request);
  if (key === null || !(await sameSecret(key, config.setupKey)))
    return refusal(401, 'unauthorized');
  const body = await readJsonBody(request, CreateInstallBody, CONTROL_BODY_MAX);
  if (!body.ok) return badBody(body.reason);
  const install = ReviewInstallId.parse(randomBase32(8));
  const hostname = tunnelHost(install, config.domain);
  let tunnel: InstallTunnel;
  try {
    tunnel = await createInstallTunnel(config, {
      install,
      hostname,
      doorSocket: body.value.doorSocket,
    });
  } catch (error) {
    return cloudflareFailure(asCloudflareApiError(error));
  }
  // From here the tunnel exists, so every way out either records it in the object or deletes it.
  let controlToken: string;
  let created: boolean;
  try {
    controlToken = await mintControlToken(config.labelKey, install);
    created = await env.INSTALL.get(env.INSTALL.idFromName(install)).create({
      install,
      tokenHash: await sha256Hex(controlToken),
      tunnelId: tunnel.tunnelId,
      dnsRecordId: tunnel.dnsRecordId,
      hostname,
    });
  } catch (error) {
    const failure = `recording the install failed: ${error instanceof Error ? error.message : String(error)}`;
    return undoTunnel(config, tunnel, failure, refusal(500, 'internal'));
  }
  if (!created) {
    return undoTunnel(
      config,
      tunnel,
      `the install id ${install} is taken`,
      refusal(409, 'install_taken'),
    );
  }
  const answer: CreateInstallAnswer = {
    v: REVIEW_V,
    install,
    controlToken,
    domain: config.domain,
    tunnel: { id: tunnel.tunnelId, hostname, token: tunnel.token },
  };
  return json(200, answer);
}

type Route = { call: ControlCall } | { response: Response };

/** The call a request names, its body parsed; a label must be the token's install's. */
async function route(
  request: Request,
  path: string[],
  install: ReviewInstallId,
  config: RouterConfig,
): Promise<Route> {
  const method = request.method;
  const body = async <T>(schema: z.ZodType<T>) => readJsonBody(request, schema, CONTROL_BODY_MAX);
  const notFound = { response: refusal(404, 'not_found') };
  const [first, second, third, fourth] = path;
  if (path.length === 1 && first === 'door-key' && method === 'PUT') {
    const parsed = await body(PutDoorKeyBody);
    return parsed.ok
      ? { call: { kind: 'putDoorKey', key: parsed.value.key } }
      : { response: badBody(parsed.reason) };
  }
  if (path.length === 1 && first === 'install' && method === 'DELETE')
    return { call: { kind: 'deleteInstall' } };
  if (path.length === 1 && first === 'check' && method === 'POST') {
    const parsed = await body(RouterCheckBody);
    return parsed.ok
      ? { call: { kind: 'check', password: parsed.value.password, label: null } }
      : { response: badBody(parsed.reason) };
  }
  if (path.length === 1 && first === 'links' && method === 'POST') {
    const parsed = await body(CreateLinkBody);
    return parsed.ok
      ? { call: { kind: 'createLink', body: parsed.value } }
      : { response: badBody(parsed.reason) };
  }
  if (path.length === 1 && first === 'mail' && method === 'GET') return { call: { kind: 'mail' } };
  if (path.length === 2 && first === 'mail' && second === 'ack' && method === 'POST') {
    const parsed = await body(MailAckBody);
    return parsed.ok
      ? { call: { kind: 'ack', body: parsed.value } }
      : { response: badBody(parsed.reason) };
  }
  if (path.length === 3 && first === 'notes' && third === 'status' && method === 'PUT') {
    const id = ReviewNoteId.safeParse(second);
    if (!id.success) return notFound;
    const parsed = await body(PutNoteStatusBody);
    return parsed.ok
      ? { call: { kind: 'noteStatus', id: id.data, body: parsed.value } }
      : { response: badBody(parsed.reason) };
  }
  if (first !== 'links' || second === undefined) return notFound;
  const label = await checkLabel(config.labelKey, second);
  if (label === null || installOf(label) !== install) return notFound;
  if (path.length === 2 && method === 'PUT') {
    const parsed = await body(PutLinkBody);
    return parsed.ok
      ? { call: { kind: 'putLink', label, body: parsed.value } }
      : { response: badBody(parsed.reason) };
  }
  if (path.length === 3 && third === 'check' && method === 'POST') {
    const parsed = await body(RouterCheckBody);
    return parsed.ok
      ? { call: { kind: 'check', password: parsed.value.password, label } }
      : { response: badBody(parsed.reason) };
  }
  if (path.length === 3 && third === 'sessions' && method === 'GET')
    return { call: { kind: 'listSessions', label } };
  if (path.length === 4 && third === 'sessions' && method === 'DELETE') {
    const session = ReviewSessionId.safeParse(fourth);
    return session.success
      ? { call: { kind: 'endSession', label, session: session.data } }
      : notFound;
  }
  return notFound;
}

/** A check's door half, sent from the Worker: the install object's own fetch can't reach the tunnel. */
async function withHello(
  json: string,
  install: ReviewInstallId,
  ask: HelloAsk,
  config: RouterConfig,
): Promise<string> {
  const hello = await doorHello({ domain: config.domain, install, ...ask });
  const checked: RouterCheckAnswer = {
    ...RouterCheckAnswer.parse(JSON.parse(json)),
    ok: hello.status === 200 && hello.doorTime !== null,
    status: hello.status,
    routerTime: Math.floor(Date.now() / 1000),
    doorTime: hello.doorTime,
  };
  return JSON.stringify(checked);
}

export async function controlRoutes(
  request: Request,
  env: Env,
  config: RouterConfig,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.split('/').slice(1);
  if (path.length === 1 && path[0] === 'installs') {
    return request.method === 'POST' ? createInstall(request, env, config) : refusal(405, 'method');
  }
  const token = bearer(request);
  const install = token === null ? null : await checkControlToken(config.labelKey, token);
  if (token === null || install === null) return refusal(401, 'unauthorized');
  const found = await route(request, path, install, config);
  if ('response' in found) return found.response;
  const stub = env.INSTALL.get(env.INSTALL.idFromName(install));
  const answer = await stub.control(await sha256Hex(token), found.call);
  const body =
    answer.hello === null || answer.json === null
      ? answer.json
      : await withHello(answer.json, install, answer.hello, config);
  return new Response(body, {
    status: answer.status,
    headers:
      answer.json === null
        ? {}
        : { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
