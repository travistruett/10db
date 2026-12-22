// The door's rules for a running development app (docs/architecture/decisions/
// 2026-12-21-a-share-runs-the-projects-own-app-in-a-copy.md). A development server is a debugging tool with a web page
// on it: beside the app it serves consoles, inspectors, stack frames, source maps and files by their path on this
// Mac. These rules keep a reviewer to the app. They judge the target as every server behind the door might read it:
// escapes undone until nothing changes, any case, repeated slashes as one. Each rule is a list, and a list can miss;
// what is behind a miss is still the sandbox's.

/** Escapes nested deeper than this name no path of an app's. */
const MAX_DECODES = 6;

/** Dot folders whose files a page of some framework loads as modules. Every other dot name is refused. */
const DOT_NAMES: ReadonlySet<string> = new Set([
  '.well-known',
  '.vite',
  '.pnpm',
  '.yarn',
  '.svelte-kit',
  '.nuxt',
  '.astro',
  '.react-router',
]);

/** First segments with two underscores that an app's own pages ask for. Every other is a framework's tool. */
const APP_UNDERSCORES: ReadonlySet<string> = new Set([
  '__manifest',
  '__data.json',
  '__clerk',
  '__nuxt_island',
  '__nuxt_content',
]);

/** Tools refused wherever they stand, since an app may be served below a base path. Matched as a prefix. */
const TOOL_PREFIXES: readonly string[] = [
  '__inspect',
  '__open-in-editor',
  '__open-stack-frame-in-editor',
  '__original-stack-frame',
  '__nextjs_',
  '__turbopack',
  '__nuxt_devtools__',
  '__devtools',
  '__debug__',
  '__web_console',
  '__better_errors',
  '___graphql',
];

/** Tools refused wherever they stand, matched whole. */
const TOOLS: ReadonlySet<string> = new Set([
  '_ignition',
  '_debugbar',
  '_profiler',
  '_wdt',
  'h2-console',
  'letter_opener',
  'webpack-dev-server',
]);

/** Tools whose names an app may use further down, so refused only as the first segment. */
const FIRST_TOOLS: ReadonlySet<string> = new Set(['telescope', 'actuator']);

/** Tools named by two segments. */
const TOOL_PAIRS: ReadonlySet<string> = new Set([
  '_next/mcp',
  '_next/hmr',
  '_next/webpack-hmr',
  'rails/info',
  'rails/conductor',
  'rails/mailers',
  'debug/pprof',
  'phoenix/live_reload',
  'dev/dashboard',
  'dev/mailbox',
]);

/** The folders at the top of a Mac's disk, for a file asked for by its path with no `/@fs/` in front. */
const DISK_ROOTS: ReadonlySet<string> = new Set([
  'applications',
  'bin',
  'cores',
  'dev',
  'etc',
  'library',
  'nix',
  'opt',
  'private',
  'sbin',
  'system',
  'tmp',
  'usr',
  'var',
  'volumes',
]);

/** Queries that make Vite answer with a file's own text. The last ones count only bare, since apps use them too. */
const FILE_QUERY = /[?&](?:(?:raw|url|inline)\b|(?:import|init|worker|sharedworker)=?(?:[?&]|$))/;
// eslint-disable-next-line no-control-regex -- control characters are what this refuses
const CONTROL = /[\u0000-\u001f\u007f]/;
/** What Vite writes for a NUL at the start of a virtual module's id. */
const VIRTUAL = '__x00__';

const lower = (text: string): string => text.toLowerCase();

/** Every escape undone, byte by byte, until none is left; null when one is malformed or they nest too deep. */
function undone(text: string): string | null {
  if (/%(?![0-9A-Fa-f]{2})/.test(text)) return null;
  let current = text;
  for (let i = 0; i < MAX_DECODES; i += 1) {
    const next = current.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    if (next === current) return next;
    current = next;
  }
  return null;
}

const segmentsOf = (path: string): string[] => lower(path).split('/').filter(Boolean);

/** Whether an absolute path is the copy's folder or inside it. A Mac's disk takes any case for the same file. */
function inFolder(path: string, folder: string): boolean {
  const wanted = segmentsOf(folder);
  const given = segmentsOf(path);
  return wanted.length > 0 && wanted.every((segment, i) => given[i] === segment);
}

/** What follows each `mark` in `text`, up to the query's next part. */
function after(text: string, mark: string): string[] {
  const found: string[] = [];
  for (let at = text.indexOf(mark); at >= 0; at = text.indexOf(mark, at + 1))
    found.push((/^[^?#&]*/.exec(text.slice(at + mark.length)) ?? [''])[0]);
  return found;
}

/** `segments` without the copy's own folder where they name it: only what is below it is the reviewer's to choose. */
function belowFolder(segments: readonly string[], folder: string): string[] {
  return segmentsOf(`/${segments.join('/')}/`.replaceAll(`/${segmentsOf(folder).join('/')}/`, '/'));
}

/** Each path on this Mac that `text` names after `/@fs/` or `/@id/`, Vite's two ways to ask for one. */
function diskPaths(text: string): string[] {
  const found = after(text, '/@fs/');
  for (let id of after(text, '/@id/')) {
    while (id.startsWith(VIRTUAL)) id = id.slice(VIRTUAL.length);
    if (id.startsWith('file:')) id = id.slice('file:'.length);
    // A package's name has no slash in front; a path on the disk does.
    if (id.startsWith('/') && !id.startsWith('/@fs/')) found.push(id);
  }
  return found;
}

/** Whether `segments` begin where a Mac's disk does. `/users/...` is one only for an account of this Mac's. */
function startsAtDisk(segments: readonly string[], folder: string): boolean {
  const [first = '', second] = segments;
  if (DISK_ROOTS.has(first)) return true;
  const [, account] = segmentsOf(folder);
  return first === 'users' && (second === account || second === 'shared');
}

/** Why a path is a tool's or a hidden file's, by the names of its segments; null when an app's page may ask for it. */
function segmentRefusal(segments: readonly string[]): string | null {
  for (const segment of segments)
    if (segment.startsWith('.') && !DOT_NAMES.has(segment)) return 'a dot name';
  const [first = ''] = segments;
  if (first.startsWith('__') && !APP_UNDERSCORES.has(first)) return "a framework's own path";
  if (FIRST_TOOLS.has(first)) return 'a development tool';
  for (const [i, segment] of segments.entries()) {
    if (TOOLS.has(segment) || TOOL_PREFIXES.some((prefix) => segment.startsWith(prefix)))
      return 'a development tool';
    if (TOOL_PAIRS.has(`${segment}/${segments[i + 1] ?? ''}`)) return 'a development tool';
  }
  return segments.at(-1)?.endsWith('.map') === true ? 'a source map' : null;
}

/** The paths of the app's own that an image route is asked to fetch for the browser, from behind the door. */
const fetchedPaths = (query: string): string[] =>
  [...after(query, 'url='), ...after(query, 'href=')].filter((value) => value.startsWith('/'));

/**
 * Why a request's target is kept from the app, or null when it goes through. `folder` is the real path of the copy
 * the app runs in, the only place on this Mac a target may name.
 */
export function devToolRefusal(target: string, folder: string): string | null {
  if (CONTROL.test(target) || target.includes('#')) return 'a character no browser sends';
  const at = target.indexOf('?');
  const path = undone(at < 0 ? target : target.slice(0, at));
  if (path === null) return 'an escape that does not decode';
  // A query may hold a stray percent sign.
  const asked = undone((at < 0 ? '' : target.slice(at)).replace(/%(?![0-9A-Fa-f]{2})/g, '%25'));
  if (asked === null) return 'an escape that does not decode';
  const query = lower(asked);
  if (CONTROL.test(path) || path.includes('\\')) return 'a character no path holds';

  for (const each of [path, ...fetchedPaths(query)]) {
    const why = segmentRefusal(belowFolder(segmentsOf(each), folder));
    if (why !== null) return why;
  }
  if (/(^|[/\\?&=])\.\.([/\\]|$)/.test(query)) return 'a step up in the query';

  if (query.includes('__debugger__')) return 'a debugger call';

  if (![...diskPaths(lower(path)), ...diskPaths(query)].every((each) => inFolder(each, folder)))
    return 'a file outside the copy';
  if (FILE_QUERY.test(query) && startsAtDisk(belowFolder(segmentsOf(path), folder), folder))
    return 'a file outside the copy';
  return null;
}

/** Request headers that carry one framework's own decisions between its parts, never a browser's to send. */
const INNER_PREFIXES = ['x-middleware-', 'x-invoke-'];
const INNER_NAMES: ReadonlySet<string> = new Set(['x-original-url', 'x-rewrite-url']);

export const isInnerHeader = (name: string): boolean =>
  INNER_NAMES.has(name) || INNER_PREFIXES.some((prefix) => name.startsWith(prefix));

/**
 * `Origin` or `Referer` as the app expects it: one that names the page's public origin names the app's own. Any other is
 * passed as it came, so the app's own check of where a request is from still refuses a stranger's page.
 */
export function asAppOrigin(value: string, publicOrigin: string, host: string): string {
  if (value === publicOrigin) return `http://${host}`;
  return value.startsWith(`${publicOrigin}/`)
    ? `http://${host}${value.slice(publicOrigin.length)}`
    : value;
}

/** The names an app may call itself by, beside the `Host` it is sent. */
const LOOPBACK_NAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

/** Every origin an app at `host` and `port` may call itself by, for the script that turns its pages' calls home. */
export function ownOrigins(host: string, port: number): string[] {
  const names = [...LOOPBACK_NAMES].map((name) => `http://${name}:${String(port)}`);
  return [...new Set([`http://${host}`, ...names])];
}

/** A `Location` on the app's own origin as a path, which the reviewer's browser follows on the public one. */
export function asPublicLocation(value: string, host: string, port: number): string {
  let url: URL;
  try {
    url = new URL(value.startsWith('//') ? `http:${value}` : value);
  } catch {
    // Relative already.
    return value;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return value;
  const own = url.host === host || (LOOPBACK_NAMES.has(url.hostname) && url.port === String(port));
  // One slash: two would name another host.
  return own ? `${url.pathname.replace(/^\/+/, '/')}${url.search}${url.hash}` : value;
}

/** Answer headers that point at a development server's own material. */
export const DEV_ANSWER_HEADERS: ReadonlySet<string> = new Set(['sourcemap', 'x-sourcemap']);

function plainPage(title: string, words: string, head = ''): Buffer {
  return Buffer.from(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">${head}<title>${title}</title>` +
      '<style>:root{color-scheme:light dark}body{display:grid;place-items:center;min-height:90vh;margin:0;' +
      'font:15px/1.5 system-ui,sans-serif;opacity:.75}</style></head>' +
      `<body><p>${words}</p></body></html>\n`,
  );
}

/** Shown while the app is still making a page, which on a development server happens the first time it is opened. */
export const PREPARING_PAGE = plainPage(
  'Opening',
  'Getting this page ready…',
  '<meta http-equiv="refresh" content="1">',
);
/** In place of a development server's error page, which prints source, settings and a console. */
export const ERROR_PAGE = plainPage('Error', 'The app had an error on this page.');
export const TOO_SLOW_PAGE = plainPage('Error', 'The app took too long to open this page.');
