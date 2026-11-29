import {
  DOOR_REFUSED_HEADER,
  DoorFrame,
  REVIEW_V,
  type REVIEW_PICKER_PATH,
  type ReviewLabel,
} from '@10db/contracts';
import { PREVIEW_COOKIE, cookiesForTheMac, sessionCookie } from './cookies';
import { doorFetch } from './door-request';
import { originOf, shellHost, type Env, type RouterConfig } from './env';
import type { Install } from './install';
import { refusal } from './json-body';
import { installOf } from './label';
import { ASLEEP_SCRIPT_PATH, asleepPage, asleepScript, signedOutPage } from './pages';
import { cookieSession } from './session-cookie';
import type { SessionClaims } from './session-token';

// `app-<label>.<domain>`, the app in the shell's frame. `open` spends a ticket; every other request is
// checked by its session token with no storage read, signed and streamed from the Mac. No `/__10db/*` path
// but `open` and the picker's script is forwarded, so a reviewer's session can't send the door's own `mail`
// or `hello`.

const TICKET = /^[A-Za-z0-9_-]{16,128}$/;
/** How long an isolate keeps an install's door key before asking its object again, so a rotation lands. */
const DOOR_KEY_TTL_MS = 60_000;
const doorKeys = new Map<string, { key: string; until: number }>();

const OWN_PATH = '/__10db';
/** The one door path a session may fetch besides `open`: the picker's script, spelled exactly so. */
const PICKER_PATH: typeof REVIEW_PICKER_PATH = '/__10db/picker.js';
/** Rounds of percent-decoding before a path that still changes counts as the door's own. */
const DECODE_ROUNDS = 4;
/** The door's answer to a request it can't verify, the signature included, when it carries its mark. */
const DOOR_REFUSED = 401;

const refusedByDoor = (answer: Response | null): answer is Response =>
  answer?.status === DOOR_REFUSED && answer.headers.has(DOOR_REFUSED_HEADER);

/**
 * `/__10db` or a path under it in any spelling a server might read it as: percent escapes decoded,
 * backslashes as slashes, repeated slashes collapsed, dot segments resolved, any case.
 */
function isOwnPath(pathname: string): boolean {
  let path = pathname;
  try {
    for (let round = 0; ; round += 1) {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      if (round === DECODE_ROUNDS) return true;
      path = decoded;
    }
  } catch {
    return true;
  }
  const segments: string[] = [];
  for (const segment of path.replaceAll('\\', '/').split('/')) {
    if (segment === '..') segments.pop();
    else if (segment !== '' && segment !== '.') segments.push(segment);
  }
  const resolved = `/${segments.join('/')}`.toLowerCase();
  return resolved === OWN_PATH || resolved.startsWith(`${OWN_PATH}/`);
}

/** The install's door key and whether it came from this isolate's cache rather than the object. */
async function doorKeyOf(
  install: string,
  stub: DurableObjectStub<Install>,
  fresh = false,
): Promise<{ key: string; cached: boolean } | null> {
  const cached = doorKeys.get(install);
  if (!fresh && cached !== undefined && cached.until > Date.now())
    return { key: cached.key, cached: true };
  const key = await stub.doorKey();
  if (key === null) doorKeys.delete(install);
  else doorKeys.set(install, { key, until: Date.now() + DOOR_KEY_TTL_MS });
  return key === null ? null : { key, cached: false };
}

/** The Mac's answer, streamed; the asleep page after the head limit, a 502 or a 530 (no connector). */
async function forward(input: {
  request: Request;
  config: RouterConfig;
  stub: DurableObjectStub<Install>;
  claims: SessionClaims;
  path: string;
  setCookie: string | null;
}): Promise<Response> {
  const { request, config, claims } = input;
  const shellOrigin = originOf(config, shellHost(config, claims.label));
  const extra: Record<string, string> =
    input.setCookie === null ? {} : { 'set-cookie': input.setCookie };
  const install = installOf(claims.label);
  const doorKey = await doorKeyOf(install, input.stub);
  if (doorKey === null) return asleepPage(shellOrigin, extra);
  const frame = DoorFrame.safeParse({
    v: REVIEW_V,
    time: Math.floor(Date.now() / 1000),
    method: request.method,
    label: claims.label,
    epoch: claims.epoch,
    path: input.path,
    generation: claims.generation,
    session: claims.session,
  });
  if (!frame.success) return refusal(400, 'malformed');
  const headers = new Headers(request.headers);
  headers.delete('cookie');
  const cookies = cookiesForTheMac(request.headers);
  if (cookies !== null) headers.set('cookie', cookies);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const send = (key: string) =>
    doorFetch({
      domain: config.domain,
      install,
      doorKey: key,
      frame: frame.data,
      headers,
      body: hasBody ? request.body : null,
    });
  let answer = await send(doorKey.key);
  // Only the door's own 401 (its mark) asks for the key again: an app's 401 is streamed as it is.
  if (refusedByDoor(answer) && doorKey.cached) {
    // A refusal under a cached key may be a rotation: ask the object again rather than wait out the
    // cache, and send once more when the key changed and there is no body already spent.
    const current = await doorKeyOf(install, input.stub, true);
    if (current !== null && current.key !== doorKey.key && !hasBody) {
      await answer.body?.cancel();
      answer = await send(current.key);
    }
  }
  if (answer === null || answer.status === 502 || answer.status === 530) {
    await answer?.body?.cancel();
    return asleepPage(shellOrigin, extra);
  }
  const response = new Response(answer.body, answer);
  response.headers.delete(DOOR_REFUSED_HEADER);
  if (input.setCookie !== null) response.headers.append('set-cookie', input.setCookie);
  return response;
}

export async function appProxy(
  request: Request,
  env: Env,
  config: RouterConfig,
  label: ReviewLabel,
): Promise<Response> {
  const url = new URL(request.url);
  const stub = env.INSTALL.get(env.INSTALL.idFromName(installOf(label)));
  const shellOrigin = originOf(config, shellHost(config, label));
  if (url.pathname === ASLEEP_SCRIPT_PATH && request.method === 'GET')
    return asleepScript(shellOrigin);
  if (url.pathname === '/__10db/open' && request.method === 'GET') {
    const ticket = url.searchParams.get('t') ?? '';
    if (!TICKET.test(ticket)) return signedOutPage();
    const spent = await stub.spendTicket(label, ticket);
    if (spent === null) return signedOutPage();
    // The ticket stays off the Mac: the door's `open` takes no query.
    return forward({
      request,
      config,
      stub,
      claims: spent.claims,
      path: '/__10db/open',
      setCookie: sessionCookie(PREVIEW_COOKIE, spent.token),
    });
  }
  const picker = url.pathname === PICKER_PATH && request.method === 'GET';
  if (!picker && isOwnPath(url.pathname)) return refusal(404, 'not_found');
  const session = await cookieSession({
    headers: request.headers,
    cookie: PREVIEW_COOKIE,
    sessionKey: config.sessionKey,
    label,
    install: stub,
  });
  if (session.kind === 'none') return signedOutPage();
  return forward({
    request,
    config,
    stub,
    claims: session.claims,
    path: picker ? PICKER_PATH : `${url.pathname}${url.search}`,
    setCookie: session.setCookie,
  });
}
