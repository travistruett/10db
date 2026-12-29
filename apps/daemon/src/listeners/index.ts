/**
 * The daemon's listeners and what each lets in, kept apart from `api/` so the devices and sharing modules can
 * name a listener without importing the API's entry point (and through it the whole daemon). Main and Share are
 * the API's; Preview is served by an app of its own (`preview-listener/`) that mounts no API route, so the
 * API's checks never see a request from it.
 */
export const Listener = { Main: 'main', Share: 'share', Preview: 'preview' } as const;
export type Listener = (typeof Listener)[keyof typeof Listener];

/**
 * How every listener treats a kept-alive socket with no request on it: it stays open until the client closes
 * it. Node's default closes one after about six seconds and tells the client five, and a client that reuses
 * the socket as it closes loses the request: WebKit on macOS 15 fails a POST with "The network connection
 * was lost" and does not send it again. An idle loopback socket costs nothing, and a stop ends them all
 * (`closeAllConnections`).
 *
 * The room for headers is for cookies. A browser sends a host's cookies to every port of it, so what a project's app
 * sets on the preview's port also comes to the share port, and past Node's 16 KB each request there would be
 * refused: the phone would lose 10db over an app's cookies. This is what Tailscale serve itself lets through.
 */
export const SERVER_OPTIONS = { keepAliveTimeout: 0, maxHeaderSize: 1024 * 1024 } as const;

/** Hono bindings a listener's fetch wrapper passes as `env`. */
export interface ApiBindings {
  readonly listener?: Listener;
}

/** The listener a request arrived on; a missing binding is the main listener. */
export function listenerOf(env: ApiBindings | undefined): Listener {
  return env?.listener ?? Listener.Main;
}

/** The Host and Origin values one listener accepts. */
export interface ListenerAllowlists {
  readonly hosts: readonly string[];
  readonly origins: readonly string[];
}
