import { describe, expect, it } from 'vitest';
import { injectIntoHead, pageNonce, pickerScriptTag } from './inject-picker';
import { PathVerdict, previewPathVerdict } from './path-rule';
import {
  appTarget,
  proxyRequestHeaders,
  proxyResponseHeaders,
  relativeLocation,
} from './rewrite-headers';

const target = appTarget('http://127.0.0.1:5173');

describe('the preview proxy rules', () => {
  it('refuses .., NUL, backslash, .git and .env* paths and passes a dev server its own odd ones', () => {
    const refused = [
      '/a/../b',
      '/%2e%2e/etc/passwd',
      '/a/%2E%2e/b',
      '/a%00b',
      '/a\\b',
      '/a%5Cb',
      '/.git/config',
      '/x/.GIT/HEAD',
      '/.env',
      '/app/.env.local',
      '/%2eenv',
      '/%2eenv.local%zz',
      '/.envrc',
      '/%c0%aeenv',
    ];
    const passed = [
      '/',
      '/node_modules/.vite/deps/react.js',
      '/node_modules/.pnpm/react@19.0.0/node_modules/react/index.js',
      '/@fs/Users/me/ws/packages/ui/src/index.ts',
      '/@vite/client',
      '/_next/static/chunks/main.js',
      '/.gitignore.txt',
      '/environment.js',
      '/.environment.js',
      '/100%',
      '/caf%E9',
      '/a..b/c',
    ];
    for (const path of refused) expect(previewPathVerdict(path), path).toBe(PathVerdict.Refuse);
    for (const path of passed) expect(previewPathVerdict(path), path).toBe(PathVerdict.Pass);
  });

  it('keeps a redirect to the app’s own origin on the preview’s host', () => {
    expect(relativeLocation('http://127.0.0.1:5173//evil.example/x?a=1', target)).toBe(
      '/evil.example/x?a=1',
    );
    for (const alias of ['http://localhost:5173/a', '//127.0.0.1:5173/a', 'http://[::1]:5173/a']) {
      expect(relativeLocation(alias, target), alias).toBe('/a');
    }
    for (const other of ['http://localhost:9999/a', 'http://app.localhost:5173/a', '/a', 'a?b']) {
      expect(relativeLocation(other, target), other).toBe(other);
    }
  });

  it('rewrites what goes to the app and what comes back', () => {
    const sent = proxyRequestHeaders(
      {
        host: 'mac.tailnet.ts.net',
        origin: 'https://mac.tailnet.ts.net',
        referer: 'https://mac.tailnet.ts.net/dash?x=1',
        cookie: '__Host-tendb-preview=secret; theme=dark',
        'tailscale-user-login': 'a@b.c',
        'cf-connecting-ip': '1.2.3.4',
        'x-forwarded-for': '100.64.0.1',
        connection: 'keep-alive',
        accept: 'text/html',
      },
      target,
      false,
    );
    expect(sent).toEqual({
      host: '127.0.0.1:5173',
      origin: 'http://127.0.0.1:5173',
      referer: 'http://127.0.0.1:5173/dash?x=1',
      cookie: 'theme=dark',
      accept: 'text/html',
    });

    const upgrade = proxyRequestHeaders(
      { connection: 'Upgrade', upgrade: 'websocket', cookie: '__Host-tendb-a=1' },
      target,
      true,
    );
    expect(upgrade).toEqual({
      connection: 'Upgrade',
      upgrade: 'websocket',
      host: '127.0.0.1:5173',
    });

    const back = proxyResponseHeaders(
      {
        location: 'http://127.0.0.1:5173/login?next=%2F',
        'set-cookie': [
          'sid=1; Domain=127.0.0.1; Path=/; HttpOnly',
          '__Host-tendb-x=2; Path=/',
          '=__Host-tendb-x=2; Path=/',
        ],
        'clear-site-data': '"cookies", "storage"',
        'cache-control': 'public, max-age=31536000, immutable',
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
        'transfer-encoding': 'chunked',
        'content-type': 'text/html',
      },
      target,
    );
    expect(back).toEqual({
      location: '/login?next=%2F',
      'set-cookie': ['sid=1; Path=/; HttpOnly'],
      'clear-site-data': '"storage"',
      'cache-control': 'no-store',
      'content-type': 'text/html',
    });
    expect(
      proxyResponseHeaders({ location: 'https://elsewhere.example/x' }, target)['location'],
    ).toBe('https://elsewhere.example/x');
  });

  it('puts the picker first in head, with the page nonce when it has one', () => {
    const html =
      '<!doctype html><html><head><meta charset="utf-8"><script nonce="abc123">1</script></head><body></body></html>';
    const nonce = pageNonce(undefined, html);
    expect(nonce).toBe('abc123');
    const tag = pickerScriptTag('/__10db/picker.js', nonce);
    expect(injectIntoHead(html, tag)).toBe(
      `<!doctype html><html><head>${tag}<meta charset="utf-8"><script nonce="abc123">1</script></head><body></body></html>`,
    );
    expect(tag).toBe('<script src="/__10db/picker.js" nonce="abc123"></script>');
    expect(pageNonce("script-src 'self' 'nonce-xyz789'", '<html></html>')).toBe('xyz789');
    expect(pickerScriptTag('/p.js', undefined)).toBe('<script src="/p.js"></script>');
    expect(injectIntoHead('<html><header>x</header><body></body></html>', tag)).toBe(
      '<html><header>x</header><body></body></html>',
    );
  });
});
