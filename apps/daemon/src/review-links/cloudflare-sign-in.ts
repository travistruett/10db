import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { ConflictError, UpstreamError } from '@10db/contracts';
import { z } from 'zod';
import type { Clock } from '../clock';
import { callCloudflare } from './cloudflare-call';

// 10db's sign-in to the builder's Cloudflare account: OAuth's authorization code with PKCE, as a public client, so
// there is no client secret. Cloudflare's page comes back to a listener on this Mac that lives for one sign-in.

/** 10db's OAuth client at Cloudflare: an identifier, not a secret. */
const CLIENT_ID = '06a0aaec44712bb19d46011519be70a2';
/** Fixed: Cloudflare sends the browser back only to an address registered with the client. */
const CALLBACK_PORT = 41_976;
const CALLBACK_PATH = '/cloudflare/callback';
/** Edit Workers in the chosen account, to set the router's setup key; read its name and its web addresses. */
const SCOPES = 'workers-scripts.edit account-settings.read zone.read';
const AUTHORIZE = 'https://dash.cloudflare.com/oauth2/auth';
const TOKEN = new URL('https://dash.cloudflare.com/oauth2/token');
const REVOKE = new URL('https://dash.cloudflare.com/oauth2/revoke');
/** How long the page may stay open. */
const WAIT_MS = 10 * 60_000;

/** What a finished sign-in gives, held in memory until it is revoked. */
export interface CloudflareToken {
  readonly access: string;
  /** None is asked for; one that comes anyway is kept only to be revoked. */
  readonly refresh: string | null;
}

export interface CloudflareSignIn {
  /** Cloudflare's page. It holds this sign-in's state, so it is never logged. */
  readonly url: string;
  /** Rejects once the sign-in is refused, runs out of time or is cancelled. */
  readonly token: Promise<CloudflareToken>;
  /** Closes the listener and drops an exchange under way. */
  cancel(): void;
}

const TokenAnswer = z.object({
  access_token: z.string().min(1).max(8_192),
  refresh_token: z.string().min(1).max(8_192).optional(),
});

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const page = (words: string): string =>
  `<!doctype html><meta charset="utf-8"><title>10db</title><style>body{font:16px/1.5 system-ui;margin:20vh auto;max-width:26rem;padding:0 1rem;color-scheme:light dark}</style><p>${words}</p>`;

function answer(response: ServerResponse, status: number, words: string): void {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
    connection: 'close',
  });
  response.end(page(words));
}

/** What the browser brought back for this sign-in: a code, or Cloudflare's word for a refusal. */
type Callback = { readonly code: string } | { readonly refused: string };

/** Null for any request that isn't this sign-in's own callback. */
function callbackOf(request: IncomingMessage, host: string, state: string): Callback | null {
  // The Host check keeps out a web page whose name was pointed at this Mac.
  if (request.method !== 'GET' || request.headers.host !== host) return null;
  const url = new URL(request.url ?? '/', `http://${host}`);
  if (url.pathname !== CALLBACK_PATH) return null;
  if (!sameText(url.searchParams.get('state') ?? '', state)) return null;
  const refused = url.searchParams.get('error');
  if (refused !== null) return { refused };
  const code = url.searchParams.get('code');
  return code === null || code === '' || code.length > 4_096 ? null : { code };
}

/**
 * Listens for Cloudflare's page to come back and answers the page to open. `port` is the registered one but in a
 * test, which passes 0.
 */
export async function openCloudflareSignIn(deps: {
  fetch: typeof fetch;
  clock: Clock;
  port?: number;
}): Promise<CloudflareSignIn> {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const ended = new AbortController();
  const callback = Promise.withResolvers<Callback>();
  let host = '';

  const server = createServer((request, response) => {
    const found = callbackOf(request, host, state);
    if (found === null) {
      answer(response, 404, 'There is nothing here.');
      return;
    }
    answer(
      response,
      200,
      'code' in found
        ? 'You are signed in. Go back to 10db, which carries on by itself. You can close this tab.'
        : 'Nothing was set up. You can close this tab and go back to 10db.',
    );
    callback.resolve(found);
  });
  const port = await new Promise<number>((done, fail) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      fail(
        error.code === 'EADDRINUSE'
          ? new ConflictError(
              `Another program, or another 10db, on this Mac is using port ${String(CALLBACK_PORT)}, which Cloudflare's sign-in comes back to. Quit it and try again.`,
            )
          : new UpstreamError(
              `10db couldn't listen for Cloudflare's sign-in (${error.code ?? 'unknown error'}). Try again.`,
            ),
      );
    });
    server.listen(deps.port ?? CALLBACK_PORT, '127.0.0.1', () => {
      const address = server.address();
      done(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });
  host = `127.0.0.1:${String(port)}`;
  const redirect = `http://${host}${CALLBACK_PATH}`;

  const timer = deps.clock.setTimeout(() => {
    callback.reject(
      new ConflictError(
        "The sign-in on Cloudflare's page wasn't finished within 10 minutes. Press Connect Cloudflare to start again.",
      ),
    );
  }, WAIT_MS);
  ended.signal.addEventListener('abort', () => {
    callback.reject(ended.signal.reason);
  });

  async function exchange(): Promise<CloudflareToken> {
    let found: Callback;
    try {
      found = await callback.promise;
    } finally {
      timer.cancel();
      // The answer under way is sent; its connection closes by itself.
      server.close();
      server.closeIdleConnections();
    }
    if ('refused' in found)
      throw new ConflictError(
        found.refused === 'access_denied'
          ? "You pressed Cancel on Cloudflare's page, so nothing was set up."
          : "Cloudflare didn't allow the sign-in. Try again, and tick only the account you use for review links.",
      );
    const given = await callCloudflare(
      deps.fetch,
      'finish the sign-in',
      TokenAnswer,
      TOKEN,
      {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          redirect_uri: redirect,
          code: found.code,
          code_verifier: verifier,
        }),
      },
      ended.signal,
    );
    return { access: given.access_token, refresh: given.refresh_token ?? null };
  }

  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirect,
    scope: SCOPES,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // Cloudflare asks each time, so nothing on this Mac gets a token without the builder, and another account can
    // be ticked.
    prompt: 'consent',
  }).toString();
  return {
    url: url.href,
    token: exchange(),
    cancel: () => {
      ended.abort();
    },
  };
}

/** Gives the sign-in up at Cloudflare. */
export async function revokeCloudflareToken(
  fetchFn: typeof fetch,
  token: CloudflareToken,
): Promise<void> {
  const held = token.refresh === null ? [token.access] : [token.refresh, token.access];
  const answers = await Promise.allSettled(
    held.map((secret) =>
      callCloudflare(fetchFn, 'end the sign-in', z.unknown(), REVOKE, {
        method: 'POST',
        body: new URLSearchParams({ client_id: CLIENT_ID, token: secret }),
      }),
    ),
  );
  for (const answered of answers) if (answered.status === 'rejected') throw answered.reason;
}
