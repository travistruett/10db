# Task 2: the door adds the picker's tag, serves `picker.js` and sends the browser policy

Read the index's Brief and Global Constraints first. Size: Core (an internet-facing check; a parser over the
app's bytes). Track B, first; runs beside task 1 and merges after it (it uses task 1's export of `GuestBrowserHost`). About 230 lines.

**Files.**

- `apps/daemon/src/review-door/`: `table.ts`, `adapter.ts`, `forward.ts`, `requests.ts`, `door-host.ts`,
  `AGENTS.md`; new `picker-tag.ts`, `picker-tag.test.ts`; `door.test.ts`.
- `apps/daemon/src/review-links/door-links.ts`: the adapter's two new fields, from the link's row
  (`adapter.picker`, `commands.browserHosts`).
- `apps/daemon/src/daemon/start.ts`: `pickerFile`, `review-picker.js` under `resolveServedAppDir()`, null
  when there is none.

**Implements** (from the index, word for word):

```ts
// review-door/table.ts: DoorLink.adapter gains
picker: 'inject' | 'off';
/** Hosts the reviewer's browser may load from and call, beside the app's own origin. */
browserHosts: string[];
// review-door/picker-tag.ts
export function pickerNonce(csp: readonly string[]): string | null;
export function pickerTagStream(nonce: string): Transform;
// review-door/adapter.ts
export function browserPolicy(link: DoorLink): string;
// review-door/door-host.ts: createDoorHost's options gain
pickerFile: string | null;
```

**What to build.**

- **The table.** Both fields are required in the schema; `browserHosts` is `z.array(GuestBrowserHost).max(100)`,
  so no entry can carry a space, a semicolon or a quote into a header.
- **`picker.js`.** `door-host` copies `pickerFile` into the door's folder as `picker.js` (0600, by rename)
  before each start, and removes a stale one when `pickerFile` is null: the door reads only its folder.
  `requests.ts` gains the own path `GET /__10db/picker.js`, for a link's generation as `open` takes one: 200
  with `content-type: text/javascript; charset=utf-8`, `cache-control: no-store`, the one-line prefix the
  index gives (the link's `shellOrigin` through `JSON.stringify`), then the file, read once per door run; 404
  when the folder has none. It counts toward the link's quota as any answer.
- **`Accept-Encoding`** is removed from a request on its way in only when it asks for a document:
  `Sec-Fetch-Dest` is `document` or `iframe`, or it is absent and `Accept` names `text/html`. Only for a link
  whose `picker` is `inject`.
- **The tag.** On the answer to a `GET` with status 200, a `content-type` of `text/html`, no `content-encoding`, for a
  link whose `picker` is `inject`: `pickerNonce` reads the answer's policies, splitting each header value at its commas: one value can hold
  several policies, and each must allow the script. A policy with no `script-src`
  and no `default-src`, or one whose effective source list has `'self'` and no `'strict-dynamic'`, needs none
  (`''`); else the first `'nonce-…'` in it; else null. Null leaves the answer alone. Otherwise the body goes
  through `pickerTagStream`, `Content-Length` is dropped and the answer is chunked. The tag is
  `<script src="/__10db/picker.js"></script>`, with `nonce="…"` when one is needed; the nonce is written only
  if it matches `^[A-Za-z0-9+/_=-]+$`. The transform matches `<head` followed by `>` or whitespace, ignoring
  case, and holds back at most 32 KB: past that, or at the stream's end, it lets everything through as it
  came. Every other answer, and every byte before and after the tag, is untouched.
- **The policy.** `browserPolicy` is `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: <hosts>;
  connect-src 'self' <hosts>; form-action 'self'`, each host as `https://<host>`. The listed hosts join
  `default-src` and `connect-src` only, never `form-action`. `adaptAnswerHeaders` adds it as one more
  `Content-Security-Policy` header on every answer piped from the guest, never on the door's own answers; a
  second policy only tightens the app's. It carries no `frame-ancestors`: framing stays the adapter's. **It
  is a guard against a careless build, not a boundary:** a page can still navigate the frame to another site,
  and the notes and docs say so in those words.
- `AGENTS.md`: "Not built: the picker's tag" goes; the tag, the path and the policy are described.

**State-table rows:** none.

**Tests.**

- **New `review-door/picker-tag.test.ts`,** pure, one file. The tag lands once, right after `<head>`, when the
  tag is split across two chunks; `<HEAD lang>` matches and `<header>` doesn't; a body with no head in 32 KB
  comes out byte for byte; `pickerNonce` answers `''` for no policy and for `script-src 'self'`, the nonce for
  `script-src 'nonce-abc' 'strict-dynamic'`, and null for `script-src 'none'` and for a policy pair where one
  allows and one forbids. Value card: `why_new=a parser over untrusted bytes`; `no_claim`: that a browser
  runs the tag.
- **`door.test.ts`,** extended with one test through the real door: an HTML page gets the tag and the second
  policy with the link's host; a PNG's bytes and length are unchanged; a link with `picker: off` gets no tag;
  `GET /__10db/picker.js` unsigned, or signed for a label not in the table, is the door's 401, and signed it starts with the
  prefix naming that link's shell origin. Value card: `why_new=permissions (the door)`; `no_claim`: the
  Worker's side of the path.

**Spec:** "2.4 The door" (the preview adapter); "3.4 The preview adapter"; the old spec's "5.1 The guest door"
(the policy) and "3.2 The browser picker" (the prefix).
