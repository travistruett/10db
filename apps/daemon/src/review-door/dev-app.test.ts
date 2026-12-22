import { describe, expect, it } from 'vitest';
import { asAppOrigin, asPublicLocation, devToolRefusal } from './dev-app';

const FOLDER = '/Users/sam/.10db/worktrees/shop/copy-1';
const refused = (target: string): boolean => devToolRefusal(target, FOLDER) !== null;

describe("a development app behind a review link's door", () => {
  it.each([
    // Files of this Mac by path, however it is spelled.
    '/@fs/etc/passwd',
    '/@fs//etc/passwd?raw??',
    '/@fs/etc/passwd?.svg?.wasm?init',
    '/%40fs/Users/sam/.ssh/id_ed25519',
    '/%2540fs/etc/hosts',
    '/@FS/etc/hosts',
    '/base/@fs/etc/hosts',
    '/@fs/Users/sam/.10db/worktrees/shop/copy-10/src/a.ts',
    `/@fs${FOLDER}/%2e%2e/copy-2/src/a.ts`,
    `/@fs${FOLDER}/..%2fcopy-2/src/a.ts`,
    '/@id//etc/passwd',
    '/@id/__x00__/etc/passwd?commonjs-proxy',
    '/@id/file:///etc/passwd',
    `/@fs${FOLDER}/.env`,
    `${FOLDER}/.git?raw`,
    '/etc/passwd?raw',
    '/private/etc/hosts?import&raw',
    '/Users/sam/notes.txt?import&url',
    '/etc/hosts?import',
    '/etc/hosts?.svg?.wasm?init',
    '/private/etc/hosts?worker&type=module',
    '/_image?href=%2F%40fs%2Fetc%2Fhosts',
    // An image route fetches what its query names from the app itself, behind the door.
    '/_next/image?url=%2F__nextjs_launch-editor%3Ffile%3Da.ts&w=640&q=75',
    '/docs/_next/image?w=640&url=%252F_next%252Fmcp',
    '/_image?href=/.env',
    '/x/?/../../../etc/passwd?import&raw',
    '/src/a.ts#/../../etc/passwd',
    // Dot names, and what no path holds.
    '/.env',
    '/%2eenv.local',
    '/src/.git/config',
    '/.next/server/app.js',
    '/..%5c..%5cetc',
    '/a%00.ts',
    '/a%0d%0ax: y',
    '/a%zz',
    '/%2525252525252e',
    // Consoles, inspectors, stack frames and maps, at the root and below a base path.
    '/__nextjs_original-stack-frames',
    '/docs/__nextjs_source-map?filename=x',
    '/docs/__turbopack_sourcemap__/a.js',
    '/__open-in-editor?file=src/a.ts',
    '/app/__inspect/',
    '/__anything-new',
    '/__10DB/mail',
    '/_next/mcp',
    '/_next/hmr?id=1',
    '/__debug__/render_panel/',
    '/_ignition/execute-solution',
    '/rails/info/routes',
    '/telescope/requests',
    '/actuator/env',
    '/debug/pprof/heap',
    '/users?__debugger__=yes&cmd=1',
    '/users?%5F_debugger__=yes&cmd=1',
    '/_next/static/chunks/main.js.map',
    '/assets/index.js.MAP?v=1',
  ])('keeps %s from the app', (target) => {
    expect(refused(target)).toBe(true);
  });

  it.each([
    '/',
    '/accounts/acc_1?tab=people&next=%2Fsettings%2Froles',
    '/users/42?url=https%3A%2F%2Fexample.com%2F100%25',
    '/search?q=50%',
    '/products/telescope',
    '/_next/static/chunks/%5Broot-of-the-server%5D__0a1b._.js',
    '/_next/static/chunks/app/(shop)/@modal/(.)photo/%5Bid%5D/page.js',
    '/_next/image?url=%2Flogo.png&w=640&q=75',
    '/_next/image?url=%2Fmedia%2F100%2525.png&w=640&q=75',
    '/_next/image?url=https%3A%2F%2Fcdn.example%2F.a%2Flogo.png&w=640&q=75',
    '/library?import=csv',
    '/login?returnUrl=%2F.hidden',
    '/accounts?_rsc=1x2y3',
    '/.well-known/openid-configuration',
    '/@vite/client',
    '/@react-refresh',
    '/@id/react/jsx-dev-runtime',
    '/@id/@scope/pkg',
    '/@id/__x00__plugin-vue:export-helper',
    `/@id/__x00__${FOLDER}/node_modules/a/index.js?commonjs-module`,
    `/@fs${FOLDER}/node_modules/.pnpm/a@1/node_modules/a/index.js?v=1a2b`,
    `${FOLDER.toUpperCase()}/src/a.css?inline`,
    '/node_modules/.vite/deps/react.js?v=1a2b',
    '/src/logo.svg?import&url',
    '/src/shader.glsl?raw',
    '/src/__generated__/graphql.ts',
    '/__manifest?p=%2F&version=1',
    '/posts/1/__data.json?x-sveltekit-invalidated=01',
  ])('lets %s through', (target) => {
    expect(devToolRefusal(target, FOLDER)).toBeNull();
  });

  it("names the app's own origin for the page's, and no other site's", () => {
    const own = (value: string) => asAppOrigin(value, 'https://app-x.10db.page', 'localhost:20001');
    expect(own('https://app-x.10db.page')).toBe('http://localhost:20001');
    expect(own('https://app-x.10db.page/a?b=1')).toBe('http://localhost:20001/a?b=1');
    for (const other of [
      'null',
      'https://evil.example',
      'https://app-x.10db.page.evil.example',
      'https://app-x.10db.page:8443',
      'https://evil.example/https://app-x.10db.page/',
    ])
      expect(own(other)).toBe(other);
  });

  it("sends a redirect to the app's own address back as a path, never as another host's", () => {
    const to = (value: string) => asPublicLocation(value, 'localhost:20001', 20_001);
    expect(to('http://localhost:20001/login?next=%2F#top')).toBe('/login?next=%2F#top');
    expect(to('http://127.0.0.1:20001/login')).toBe('/login');
    expect(to('http://localhost:20001//evil.example/x')).toBe('/evil.example/x');
    for (const kept of [
      '/login',
      '?tab=1',
      'https://accounts.example/oauth',
      'http://localhost:3000/',
    ])
      expect(to(kept)).toBe(kept);
  });
});
