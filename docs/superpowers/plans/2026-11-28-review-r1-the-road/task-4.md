# Task 4: the door: signatures, the table, fixed destinations, limits and the adapter's headers

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Core (permissions: the check between
the internet and a server on the Mac). Track A, after tasks 1 and 2 are merged. Runs beside tasks 3, 5 or 6.
Task 7 waits for it. About 400 lines.

**Files** (in `apps/daemon/src/review-door/`).

- `main.ts` (task 1 left it refusing everything): the server, wired from the files below.
- New: `signature.ts` (the header, the time window, the HMAC), `table.ts` (widen task 1's schema to the index's
  `DoorTable`; load it from `table.json`), `forward.ts` (the one way a request reaches a guest server),
  `adapter.ts` (framing headers, the service-worker refusal, the two fixed headers), `limits.ts` (connections,
  the byte quota).
- New: `door.test.ts`. `AGENTS.md`: the door's notes.

**Implements:** `DoorTable` and the door's signed paths (quoted at the end). **Calls:** `DoorFrame`,
`doorSigningInput`, `parseDoorHeader`, `DOOR_HEADER`, `DOOR_FRAME_HEADERS`, `DOOR_SKEW_SECONDS`, `DOOR_NO_LINK` from
`@10db/contracts`.

**What to build.**

- **Before any signature:** at most 256 connections, 10 s for a request's headers (`headersTimeout`), 64 KB of
  headers (`maxHeaderSize`).
- **The signature.** `X-10db-Door: v1,<unix seconds>,<hmac>`. The door rebuilds the frame from the request
  itself (method, path with query) and from the four `DOOR_FRAME_HEADERS` the Worker sets beside it (label, epoch,
  generation, session), which are stripped with the rest. It checks: the header parses; the
  time is within 60 s of the door's clock; the HMAC over `doorSigningInput` matches under the key
  (`timingSafeEqual`); for a link's request, the label is in the table, its epoch is the table's, it hasn't
  expired, and the generation is one of its Live or Draining ones. Any failure answers 401 with no body that
  says which check failed, and logs the reason with the correlation id.
- **Fixed destinations.** A request goes to `127.0.0.1:<port>` of the generation the table names, and nowhere
  else. No port, host or URL from the request is used. An absolute-form target, `CONNECT` and an `Upgrade` are
  refused (400, 405, 501: no WebSockets in the first version). `Host` is set to the generation's `host`. Removed
  on the way in: hop-by-hop headers, `X-Forwarded-*`, `Cf-*`, `X-10db-*`, and the two review cookies out of
  `Cookie` (the app's own cookies stay). No redirect is followed: a 3xx goes back as it is.
- **The door's own paths,** after the signature: `GET /__10db/hello` → `{ v, now }`; `POST /__10db/mail` → one
  `{"kind":"mail"}` line on stdout, 204; `GET /__10db/open` → a 302 to the generation's `route` with its
  `cookies` as `Set-Cookie` lines (host-only, as given). `mail` is refused unless the
  frame's label is `DOOR_NO_LINK`, with epoch 0 and generation 0; `hello` takes `DOOR_NO_LINK` or a label in the
  table at its epoch, since a link's check is signed for its label (spec §3.1, step 5).
  The test starts the door as `process.execPath --import tsx` (task 1's note).
- **The adapter, on answers.** `framing: rewrite` replaces `X-Frame-Options` and the `frame-ancestors` directive
  with the shell's origin; `framing: app` touches neither. A request with `Service-Worker: script` gets 404
  unless `serviceWorker: allow`. Every answer gets `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`.
  Bodies are streamed and never read. **Not here:** the picker's tag and `/__10db/picker.js` (R2b, index call
  11), so `Accept-Encoding` is left alone.
- **Limits.** At most 64 open connections a link (429 past it). The link's `quotaBytesLeft` is counted down by
  answer bytes; at zero the link answers 429 until a new table raises it. The count is in the door's memory;
  carrying it across a restart is R2a's, with the link rows.
- **A reload.** A link or generation that leaves the table has its open answers destroyed before the door
  prints the new version, so `setTable` resolving means the old streams are closed.

**State-table rows:** none of the index's. Spec §3.6's row "any live → expiry, Revoke" is what the reload rule
serves.

**Tests.** One file, `door.test.ts`: the real door process (plain launch) on a socket in a temp dir, a stand-in
app on a loopback port, a table the test writes. The cases spec §9 names, the WebSocket one changed:

- an unsigned, a stale (61 s) and a wrongly signed request never reach the app (it records every request);
- a label reaches only its own registered instance, with a second instance listening;
- an absolute-form target and `CONNECT` are refused;
- a request signed for an older epoch is refused;
- a link leaving the table ends its open streamed answer before `setTable` resolves.

Value card: `why_new=permissions`. The door reading only its folder is task 1's Seatbelt case.

**Decision to write** (named in words until its file exists): the door takes no WebSocket in the first version.
Why: `cloudflared` 2026.11.2 answers 502 upgrading to a Unix-socket origin (R0, unknown 3); a loopback port for
the door, with the profile allowing only that port, is the later fix.

**Until this lands,** the door refuses everything, so task 7's Test can't pass.

**Spec:** "2.4 The door" (all but the picker tag and the last bullet); "3.4 The preview adapter" (`framing`,
`serviceWorker`); "5. Revoke, retention and operations" (Revoke, Versions); "9. Tests and docs" (the door's
bullet).

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
// table.ts: read from disk, so parsed with zod
export const DoorTable: z.ZodType<DoorTable>; // { v, version, links: DoorLink[] }
// DoorLink: { label, epoch, expiresAt, quotaBytesLeft, shellOrigin, adapter: { framing, serviceWorker },
//             generations: [{ number, state: 'live' | 'draining', port, host, route, cookies: string[] }] }
```

The door reads `{"kind":"key",…}` then `{"kind":"reload","version":n}` lines on stdin and writes
`{"kind":"table","version":n}` and `{"kind":"mail"}` lines on stdout. Signed paths of its own: `GET /__10db/hello`
(→ `{ v, now }`), `POST /__10db/mail`, `GET /__10db/open`. `mail` is refused unless it carries
`DOOR_NO_LINK`, epoch 0 and generation 0. `hello` takes `DOOR_NO_LINK` (the install's check) or a label in the
table at its epoch (a link's check). The Worker's 404 on the app's host keeps a reviewer's session from sending
either.
