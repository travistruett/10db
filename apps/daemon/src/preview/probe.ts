import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

/** How long one look at the app address waits for an answer. */
const PROBE_TIMEOUT_MS = 1_000;

/** How long a look at a page's status waits: a dev server compiles a page on its first load. */
const STATUS_TIMEOUT_MS = 30_000;

/** Node's errors for a TLS server whose certificate isn't trusted: a server answered all the same. */
const UNTRUSTED_CERTIFICATE: ReadonlySet<string> = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** How one GET ended: with a response, or without one and, for an error, Node's code. */
type Looked = { readonly status: number | null } | { readonly errorCode: string | undefined };

function look(url: URL, timeoutMs: number, signal?: AbortSignal): Promise<Looked> {
  return new Promise((resolve) => {
    const options = {
      method: 'GET',
      timeout: timeoutMs,
      ...(signal === undefined ? {} : { signal }),
    };
    const req = url.protocol === 'https:' ? httpsRequest(url, options) : httpRequest(url, options);
    req.on('response', (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? null });
      req.destroy();
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ errorCode: undefined });
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      resolve({ errorCode: error.code });
    });
    req.end();
  });
}

/**
 * Whether anything answers at the app address: any HTTP response counts, an error page included,
 * since a dev server that answers 500 is running. An https dev server with a certificate of its own
 * answers too: certificates are still checked, and a handshake refused only for the certificate
 * means a TLS server is there. A refused or silent address does not.
 */
export async function answers(appUrl: string): Promise<boolean> {
  const url = URL.parse(appUrl);
  if (url === null) return false;
  const looked = await look(url, PROBE_TIMEOUT_MS);
  if ('status' in looked) return true;
  return looked.errorCode !== undefined && UNTRUSTED_CERTIFICATE.has(looked.errorCode);
}

/**
 * The status the app address answers a GET of `route` with, as the probe looks at it; null when nothing
 * answers (refused, silent, or an untrusted certificate with no page).
 */
export async function statusAt(
  appUrl: string,
  route: string,
  signal?: AbortSignal,
): Promise<number | null> {
  const url = URL.parse(route, appUrl);
  if (url === null) return null;
  const looked = await look(url, STATUS_TIMEOUT_MS, signal);
  return 'status' in looked ? looked.status : null;
}
