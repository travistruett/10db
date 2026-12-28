import { createHash } from 'node:crypto';

// The page the browser lands on when Cloudflare sends it back to this Mac. It loads nothing: its style, its icon and
// its one script are in the answer, and the listener that serves it is gone a moment later.

/** How a visit to the listener ended. */
export const ReturnPage = {
  SignedIn: 'signed_in',
  Refused: 'refused',
  Nothing: 'nothing',
} as const;
export type ReturnPage = (typeof ReturnPage)[keyof typeof ReturnPage];

interface Words {
  readonly mark: 'done' | 'stopped';
  readonly title: string;
  readonly text: string;
}

const WORDS: Record<ReturnPage, Words> = {
  [ReturnPage.SignedIn]: {
    mark: 'done',
    title: 'Signed in to Cloudflare',
    text: '10db is finishing the setup by itself. You can close this tab and go back to 10db.',
  },
  [ReturnPage.Refused]: {
    mark: 'stopped',
    title: 'Nothing was set up',
    text: 'You can close this tab. To try again, press Connect Cloudflare in 10db.',
  },
  [ReturnPage.Nothing]: {
    mark: 'stopped',
    title: 'There is nothing here',
    text: '10db uses this page only while it waits for you to sign in to Cloudflare.',
  },
};

/** The app icon (`apps/desktop/app-icon.svg`) without its shadow and glow. */
const ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 100 824 824"><rect x="100" y="100" width="824" height="824" rx="186" fill="#12181b"/><g transform="translate(199.96 624.49) scale(.31687)"><path fill="#eef2f3" d="M344 0L192 0L192-467L38-467L38-578L99-578Q165-578 194-606.5Q223-635 223-710L344-710ZM760 16Q666 16 598-29Q530-74 493.5-157Q457-240 457-354Q457-469 494-552.5Q531-636 598.5-681Q666-726 760-726Q853-726 920.5-681Q988-636 1025-552.5Q1062-469 1062-354Q1062-240 1025.5-157Q989-74 921-29Q853 16 760 16ZM760-112Q830-112 867.5-173Q905-234 905-354Q905-474 867.5-536Q830-598 760-598Q689-598 651.5-536Q614-474 614-354Q614-234 651.5-173Q689-112 760-112Z"/><path fill="#20c997" d="M1305.94 9.36Q1252.12 9.36 1213.12-17.16Q1174.12-43.68 1153.06-92.04Q1132-140.4 1132-206.7Q1132-273 1153.06-321.36Q1174.12-369.72 1213.12-396.24Q1252.12-422.76 1305.94-422.76Q1351.18-422.76 1387.06-400.53Q1422.94-378.3 1438.54-340.86L1438.54-553.8L1490.02-553.8L1490.02 0L1444.78 0L1442.44-77.22Q1425.28-36.66 1388.23-13.65Q1351.18 9.36 1305.94 9.36ZM1314.52-39.78Q1373.02-39.78 1405.78-85.41Q1438.54-131.04 1438.54-206.7Q1438.54-281.58 1405.78-327.6Q1373.02-373.62 1314.52-373.62Q1256.02-373.62 1220.92-328.77Q1185.82-283.92 1185.82-206.7Q1185.82-130.26 1220.92-85.02Q1256.02-39.78 1314.52-39.78ZM1755.22 9.36Q1708.42 9.36 1673.32-14.43Q1638.22-38.22 1621.06-76.44L1618.72 0L1573.48 0L1573.48-553.8L1624.96-553.8L1624.96-340.86Q1640.56-374.4 1674.88-398.58Q1709.2-422.76 1755.22-422.76Q1809.04-422.76 1848.82-396.24Q1888.6-369.72 1910.05-321.36Q1931.5-273 1931.5-206.7Q1931.5-140.4 1910.05-92.04Q1888.6-43.68 1848.82-17.16Q1809.04 9.36 1755.22 9.36ZM1752.88-39.78Q1809.82-39.78 1843.36-85.02Q1876.9-130.26 1876.9-206.7Q1876.9-283.92 1843.75-328.77Q1810.6-373.62 1753.66-373.62Q1694.38-373.62 1659.67-327.99Q1624.96-282.36 1624.96-206.7Q1624.96-131.04 1659.28-85.41Q1693.6-39.78 1752.88-39.78Z"/></g></svg>',
)}`;

/** The colours are the app's own: Selenized light, and Selenized dark when the Mac is dark. */
const STYLE = `:root{color-scheme:light dark;--page:#fbf3db;--card:#ece3cc;--edge:#d5cdb6;--ink:#3a4d53;--soft:#53676d;--done:#009c8f;--stopped:#ad8900}
@media (prefers-color-scheme:dark){:root{--page:#103c48;--card:#184956;--edge:#2d5b69;--ink:#cad8d9;--soft:#adbcbc;--done:#41c7b9;--stopped:#dbb32d}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--page);color:var(--soft);font:15px/1.55 system-ui,sans-serif}
main{box-sizing:border-box;width:min(25rem,calc(100vw - 2rem));margin-bottom:12vh;padding:2.25rem 2rem;text-align:center;background:var(--card);border:1px solid var(--edge);border-radius:14px}
.icon{position:relative;width:60px;height:60px;margin:0 auto 1.25rem}
.icon img{display:block;width:100%;height:100%}
.icon svg{position:absolute;right:-9px;bottom:-7px;border:3px solid var(--card);border-radius:50%;background:var(--mark)}
.done{--mark:var(--done)}.stopped{--mark:var(--stopped)}
h1{margin:0 0 .4rem;color:var(--ink);font-size:1.15rem;font-weight:600;line-height:1.35}
p{margin:0;text-wrap:balance}`;

const MARK_PATH = { done: 'M7 12.5l3.2 3.2L17 9', stopped: 'M12 7v6M12 16.5v.01' } as const;

/** Takes Cloudflare's one-time code, spent by now, out of the address bar and the browser's history. */
const SCRIPT = "history.replaceState(null,'','/')";

/** Lets this page's own style, icon and script run, and nothing else. */
export const RETURN_PAGE_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  `script-src 'sha256-${createHash('sha256').update(SCRIPT).digest('base64')}'`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function returnPage(kind: ReturnPage): string {
  const { mark, title, text } = WORDS[kind];
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title} · 10db</title>
<link rel="icon" href="${ICON}">
<style>${STYLE}</style>
<script>${SCRIPT}</script>
<main>
<div class="icon ${mark}"><img src="${ICON}" alt="10db"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--card)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${MARK_PATH[mark]}"/></svg></div>
<h1>${title}</h1>
<p>${text}</p>
</main>
</html>
`;
}
