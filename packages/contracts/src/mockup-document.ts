// Shape spec §10.3. A mock-up is HTML the session wrote, so it is drawn with no script of its own and no
// network, by the window's sandboxed iframe and by the pictures browser alike: both read this one copy.
// The window's full-size viewer alone adds one script of 10db's, pinned by its hash, which tells the
// viewer about ← and →: a frame keeps its keys to itself.

import { z } from 'zod';

/** The mockup document's policy: no script, no network, no frame; inline styles and data images only. */
export const MOCKUP_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/** The keys that step between mock-ups. */
export const MockupStepKey = { Previous: 'ArrowLeft', Next: 'ArrowRight' } as const;
export type MockupStepKey = (typeof MockupStepKey)[keyof typeof MockupStepKey];

const MOCKUP_KEY_MESSAGE = '10db:mockup-key';

/** What the pinned script posts to the window. */
export const MockupKeyMessage = z.object({
  type: z.literal(MOCKUP_KEY_MESSAGE),
  key: z.enum(MockupStepKey),
});

/** Where ← and → belong to the mock-up: whatever moves a caret or a value with them. */
const KEEPS_ARROWS =
  'textarea,select,audio,video,input:not([type=button],[type=submit],[type=reset],[type=checkbox],[type=color],[type=file],[type=image],[type=hidden])';

/**
 * The one script a mock-up's frame may run. Its hash is below and in the window's CSP
 * (`apps/desktop/src-tauri/tauri.conf.json`), which the frame inherits: a change here changes all three.
 */
export const MOCKUP_KEY_SCRIPT = `addEventListener('keydown', (event) => {
  if (!${JSON.stringify(Object.values(MockupStepKey))}.includes(event.key)) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const at = event.composedPath()[0];
  if (at.isContentEditable || at.matches?.('${KEEPS_ARROWS}')) return;
  parent.postMessage({ type: '${MOCKUP_KEY_MESSAGE}', key: event.key }, '*');
});`;

export const MOCKUP_KEY_SCRIPT_HASH = 'sha256-4pFcqAHD9JSMmgm/ArqGlYc4XpeV3fFn/TissX8HNgI=';

function documentUnder(policy: string, head: string, html: string): string {
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"><meta charset="utf-8">${head}</head><body>${html}</body></html>`;
}

/** The document for a mockup: its policy first, before anything the mockup holds. */
export function mockupDocument(html: string): string {
  return documentUnder(MOCKUP_CSP, '', html);
}

/**
 * The mockup's document with the pinned script, for a frame sandboxed with `allow-scripts` alone. Null for
 * a mockup naming `http-equiv`: a frame that may run scripts also obeys a `<meta>` refresh, which would
 * leave the document, so such a mockup stays in the frame that runs nothing.
 */
export function mockupKeyDocument(html: string): string | null {
  if (/http-equiv/i.test(html)) return null;
  return documentUnder(
    `${MOCKUP_CSP}; script-src '${MOCKUP_KEY_SCRIPT_HASH}'`,
    `<script>${MOCKUP_KEY_SCRIPT}</script>`,
    html,
  );
}
