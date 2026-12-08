import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MOCKUP_KEY_SCRIPT, MOCKUP_KEY_SCRIPT_HASH, SHARE_PORT_DEFAULT } from '@10db/contracts';
import { z } from 'zod';
import config from './vite.config';
import {
  CspDirectiveMissingError,
  IMG_SRC_DIRECTIVE,
  windowConnectSrc,
  windowImgSrc,
} from './window-csp';

const TauriConf = z.object({ app: z.object({ security: z.object({ csp: z.string() }) }) });

function shellCsp(): string {
  const raw: unknown = JSON.parse(
    readFileSync(resolve(import.meta.dirname, 'src-tauri/tauri.conf.json'), 'utf8'),
  );
  return TauriConf.parse(raw).app.security.csp;
}

describe('the window CSP', () => {
  it("is the shell's own img-src directive", () => {
    expect(windowImgSrc(shellCsp())).toBe("img-src 'self' data:");
    expect(IMG_SRC_DIRECTIVE).toBe(windowImgSrc(shellCsp()));
  });

  it('reaches IPC, loopback and tailnet names on the share port, and no other origin', () => {
    expect(windowConnectSrc(shellCsp()).split(/\s+/)).toEqual([
      'connect-src',
      "'self'",
      'ipc:',
      'http://ipc.localhost',
      'http://127.0.0.1:*',
      'ws://127.0.0.1:*',
      `https://*.ts.net:${String(SHARE_PORT_DEFAULT)}`,
      `wss://*.ts.net:${String(SHARE_PORT_DEFAULT)}`,
    ]);
    expect(SHARE_PORT_DEFAULT).toBe(4319);
  });

  it("runs the app's own script files and one other script, the mock-up viewer's, by its hash", () => {
    const hash = `sha256-${createHash('sha256').update(MOCKUP_KEY_SCRIPT).digest('base64')}`;
    expect(MOCKUP_KEY_SCRIPT_HASH).toBe(hash);
    const scripts = shellCsp()
      .split(';')
      .map((entry) => entry.trim())
      .filter((entry) => entry.startsWith('script-src'));
    expect(scripts).toEqual([`script-src 'self' '${hash}'`]);
  });

  it('refuses a policy with no img-src, rather than serve a page with none', () => {
    expect(() => windowImgSrc("default-src 'self'")).toThrow(CspDirectiveMissingError);
    expect(() => windowImgSrc("default-src 'self'")).toThrow('img-src');
  });

  it('is sent by Vite with every page it serves, in dev and in preview', () => {
    const headers = { 'Content-Security-Policy': "img-src 'self' data:" };
    expect(config.server?.headers).toEqual(headers);
    expect(config.preview?.headers).toEqual(headers);
  });
});
