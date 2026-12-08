import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

// The installed window runs under the CSP in src-tauri/tauri.conf.json. `pnpm dev` and `pnpm dev:factory`
// serve the same UI from Vite, which has no CSP of its own, so what the shape view draws (Mermaid's SVG
// in the live document) would be held safe only by the checks in views/shape/attachments/safe-render.ts.
// Vite sends the window's img-src with its pages, so a load those checks miss (`new Image()`, a
// stylesheet url()) is stopped in the browser modes too. Only img-src: the dev server needs inline
// scripts for hot reload and its own websocket, which the rest of the window's policy would refuse.

const TauriConf = z.object({ app: z.object({ security: z.object({ csp: z.string() }) }) });

/** The window's CSP lacks a directive the dev server or a check relies on. */
export class CspDirectiveMissingError extends Error {
  override readonly name = 'CspDirectiveMissingError';
  readonly directive: string;

  constructor(directive: string) {
    super(`The window CSP has no ${directive} directive`);
    this.directive = directive;
  }
}

function directive(csp: string, name: string): string {
  const found = csp
    .split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry === name || entry.startsWith(`${name} `));
  if (found === undefined) throw new CspDirectiveMissingError(name);
  return found;
}

/** The `img-src` directive of a CSP string. Throws when it has none, so a page is never served without. */
export function windowImgSrc(csp: string): string {
  return directive(csp, 'img-src');
}

/**
 * The `connect-src` directive of a CSP string: the origins the window may fetch or open a socket to. Tailnet
 * names are allowed on the share port only; any other port would reach other people's Funnel hosts.
 */
export function windowConnectSrc(csp: string): string {
  return directive(csp, 'connect-src');
}

/** The installed window's whole CSP, read from the shell's config so the two cannot drift. */
export const WINDOW_CSP = TauriConf.parse(
  JSON.parse(readFileSync(resolve(import.meta.dirname, 'src-tauri/tauri.conf.json'), 'utf8')),
).app.security.csp;

export const IMG_SRC_DIRECTIVE = windowImgSrc(WINDOW_CSP);
