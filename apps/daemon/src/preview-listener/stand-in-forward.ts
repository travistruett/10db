/**
 * What answers a session's request until the reverse proxy to the project's app is built: a plain 503 that says
 * so. It reads nothing of the request and forwards nothing, so a session reaches no page of 10db's through it.
 */
export function standInForward(): Promise<Response> {
  return Promise.resolve(
    new Response('The page is not available here yet.\n', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    }),
  );
}
