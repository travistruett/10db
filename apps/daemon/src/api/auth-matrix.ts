import { Listener } from '../listeners';

export const RouteClass = {
  Health: 'health',
  Mcp: 'mcp',
  BuilderMcp: 'builder_mcp',
  ScreensClaim: 'screens_claim',
  Stream: 'stream',
  Ticket: 'ticket',
  Pair: 'pair',
  AppStatic: 'app_static',
  Api: 'api',
  /** The preview listener's `GET /__10db/open`: clears the browser's site data and hands over the ticket. */
  PreviewOpen: 'preview_open',
  /** The preview listener's `POST /__10db/enter`: spends the ticket and sets the session's cookies. */
  PreviewEnter: 'preview_enter',
  /** Any other `/__10db/` path on the preview listener: reserved for 10db, answered with nothing. */
  PreviewReserved: 'preview_reserved',
  /** Every other path on the preview listener: the project's app, passed on once a session holds. */
  PreviewApp: 'preview_app',
} as const;
export type RouteClass = (typeof RouteClass)[keyof typeof RouteClass];

export const Credential = {
  None: 'none',
  Ui: 'ui',
  DevUi: 'dev_ui',
  Render: 'render',
  Device: 'device',
  Ticket: 'ticket',
  /** The 10db-task skill's own token: the API on the main listener, as an agent. */
  AgentSkill: 'agent_skill',
  /** A bearer that is none of 10db's: an MCP session token, a stale or foreign token. */
  Unknown: 'unknown',
  /** The preview listener's own cookie; it exists nowhere else, and no API row passes it. */
  PreviewSession: 'preview_session',
} as const;
export type Credential = (typeof Credential)[keyof typeof Credential];

export const AuthVerdict = {
  Pass: 'pass',
  Unauthorized: 'unauthorized',
  NotFound: 'not_found',
} as const;
export type AuthVerdict = (typeof AuthVerdict)[keyof typeof AuthVerdict];

/** Classifies a request by exact path (one trailing slash removed); only `/app/` matches by prefix. */
export function routeClassOf(method: string, path: string): RouteClass {
  const p = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  const m = method.toUpperCase();
  if (p === '/health') return RouteClass.Health;
  if (p === '/mcp') return RouteClass.Mcp;
  if (p === '/builder/mcp') return RouteClass.BuilderMcp;
  if (p === '/screens/claim' && m === 'POST') return RouteClass.ScreensClaim;
  if (p === '/events/stream') return RouteClass.Stream;
  if (p === '/events/ticket' && m === 'POST') return RouteClass.Ticket;
  if (p === '/devices/pair' && m === 'POST') return RouteClass.Pair;
  if ((m === 'GET' || m === 'HEAD') && (p === '/app' || p.startsWith('/app/'))) {
    return RouteClass.AppStatic;
  }
  return RouteClass.Api;
}

/** The directory of the paths 10db keeps for itself on the preview listener; the app never sees them. */
export const PREVIEW_RESERVED_PREFIX = '/__10db/';
export const PREVIEW_OPEN_PATH = '/__10db/open';
export const PREVIEW_ENTER_PATH = '/__10db/enter';

/**
 * Classifies a request on the preview listener. This is not `routeClassOf`: an app's own `/health`, `/app` or
 * `/events/stream` is the app's, so only the `/__10db/` paths are 10db's and the rest is one class.
 */
export function previewRouteClassOf(method: string, path: string): RouteClass {
  const m = method.toUpperCase();
  if (path === PREVIEW_OPEN_PATH && (m === 'GET' || m === 'HEAD')) return RouteClass.PreviewOpen;
  if (path === PREVIEW_ENTER_PATH && m === 'POST') return RouteClass.PreviewEnter;
  if (path === PREVIEW_RESERVED_PREFIX.slice(0, -1) || path.startsWith(PREVIEW_RESERVED_PREFIX)) {
    return RouteClass.PreviewReserved;
  }
  return RouteClass.PreviewApp;
}

type Row = Partial<Record<Credential, AuthVerdict>>;

const every = (verdict: AuthVerdict): Row => ({
  [Credential.None]: verdict,
  [Credential.Ui]: verdict,
  [Credential.DevUi]: verdict,
  [Credential.Render]: verdict,
  [Credential.Device]: verdict,
  [Credential.Ticket]: verdict,
  [Credential.AgentSkill]: verdict,
  [Credential.Unknown]: verdict,
  [Credential.PreviewSession]: verdict,
});
const pass = (...credentials: Credential[]): Row =>
  Object.fromEntries(credentials.map((c) => [c, AuthVerdict.Pass]));

/** The preview listener's own classes, which the API's listeners never produce: nothing is there. */
const NO_PREVIEW_CLASSES = {
  [RouteClass.PreviewOpen]: every(AuthVerdict.NotFound),
  [RouteClass.PreviewEnter]: every(AuthVerdict.NotFound),
  [RouteClass.PreviewReserved]: every(AuthVerdict.NotFound),
  [RouteClass.PreviewApp]: every(AuthVerdict.NotFound),
} as const;

const MATRIX: Record<Listener, Record<RouteClass, Row>> = {
  [Listener.Main]: {
    [RouteClass.Health]: every(AuthVerdict.Pass),
    [RouteClass.Mcp]: pass(Credential.None, Credential.Unknown),
    [RouteClass.BuilderMcp]: pass(Credential.Ui),
    [RouteClass.ScreensClaim]: pass(Credential.Ui, Credential.DevUi, Credential.Render),
    [RouteClass.Stream]: pass(Credential.Ticket),
    [RouteClass.Ticket]: pass(Credential.Ui, Credential.DevUi),
    [RouteClass.Pair]: every(AuthVerdict.NotFound),
    [RouteClass.AppStatic]: every(AuthVerdict.NotFound),
    [RouteClass.Api]: pass(
      Credential.Ui,
      Credential.DevUi,
      Credential.Render,
      Credential.AgentSkill,
    ),
    ...NO_PREVIEW_CLASSES,
  },
  [Listener.Share]: {
    [RouteClass.Health]: every(AuthVerdict.Pass),
    [RouteClass.Mcp]: every(AuthVerdict.NotFound),
    [RouteClass.BuilderMcp]: every(AuthVerdict.NotFound),
    [RouteClass.ScreensClaim]: pass(Credential.Device),
    [RouteClass.Stream]: pass(Credential.Ticket),
    [RouteClass.Ticket]: pass(Credential.Device),
    [RouteClass.Pair]: pass(Credential.None),
    [RouteClass.AppStatic]: pass(Credential.None),
    [RouteClass.Api]: pass(Credential.Device),
    ...NO_PREVIEW_CLASSES,
  },
  // The preview listener serves the project's app and none of 10db's API: every API class is absent, whatever
  // credential comes with it. Its only 10db paths are the two that open a session.
  [Listener.Preview]: {
    [RouteClass.Health]: every(AuthVerdict.NotFound),
    [RouteClass.Mcp]: every(AuthVerdict.NotFound),
    [RouteClass.BuilderMcp]: every(AuthVerdict.NotFound),
    [RouteClass.ScreensClaim]: every(AuthVerdict.NotFound),
    [RouteClass.Stream]: every(AuthVerdict.NotFound),
    [RouteClass.Ticket]: every(AuthVerdict.NotFound),
    [RouteClass.Pair]: every(AuthVerdict.NotFound),
    [RouteClass.AppStatic]: every(AuthVerdict.NotFound),
    [RouteClass.Api]: every(AuthVerdict.NotFound),
    [RouteClass.PreviewOpen]: pass(Credential.None, Credential.PreviewSession),
    [RouteClass.PreviewEnter]: pass(Credential.None, Credential.PreviewSession),
    [RouteClass.PreviewReserved]: every(AuthVerdict.NotFound),
    [RouteClass.PreviewApp]: pass(Credential.PreviewSession),
  },
};

/** The spec §4.3 table. A pass here is followed by the dev-UI and render read limits, as today. */
export function authorize(
  listener: Listener,
  route: RouteClass,
  credential: Credential,
): AuthVerdict {
  return MATRIX[listener][route][credential] ?? AuthVerdict.Unauthorized;
}
