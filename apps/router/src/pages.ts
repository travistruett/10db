import { REVIEW_V } from '@10db/contracts';

// The Worker's own small pages. None carries a `style=` attribute or an inline script, so each is served
// under a policy with no `'unsafe-inline'`.

const PLAIN_POLICY = "default-src 'none'; base-uri 'none'; form-action 'none'";

function page(
  status: number,
  title: string,
  text: string,
  extra: Record<string, string> = {},
): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><p>${text}</p></body></html>\n`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': `${PLAIN_POLICY}; frame-ancestors 'none'`,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...extra,
    },
  });
}

/** Every host the router doesn't serve, a label whose tag is wrong, and a link that has ended. */
export function endedPage(): Response {
  return page(410, 'This link has ended', 'This link has ended.');
}

/** A call that carries a `v` this router doesn't speak: the page was loaded before an update. */
export function reloadPage(): Response {
  return page(409, 'Reload this page', 'This page is out of date. Reload it to continue.');
}

/** The app's frame without a session that stands. */
export function signedOutPage(): Response {
  return page(401, 'Sign in again', 'This session has ended. Open the link again to sign in.');
}

export const ASLEEP_SCRIPT_PATH = '/__10db/asleep.js';

/** Served in the app's frame when the Mac doesn't answer: its script tells the shell. */
export function asleepPage(shellOrigin: string, extra: Record<string, string> = {}): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Asleep</title><script src="${ASLEEP_SCRIPT_PATH}"></script></head><body><p>The Mac is asleep. The preview is back when it is.</p></body></html>\n`;
  return new Response(html, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': `${PLAIN_POLICY}; script-src 'self'; frame-ancestors ${shellOrigin}`,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...extra,
    },
  });
}

export function asleepScript(shellOrigin: string): Response {
  const message = JSON.stringify({ v: REVIEW_V, kind: 'asleep' });
  const script = `window.parent.postMessage(${message}, ${JSON.stringify(shellOrigin)});\n`;
  return new Response(script, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
