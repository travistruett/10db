# Task 2: the window may talk to a tailnet address, and nothing else new

Read the index's Brief and Global Constraints first. Size: Core (the window's allowed origins), and small. Goal
task `tsk_01a21a42-37ab-720a-bf01-e863c91c41d2`.

**Files:** `apps/desktop/src-tauri/tauri.conf.json`; `apps/desktop/window-csp.ts` and `window-csp.test.ts`;
`apps/desktop/e2e/window-csp.spec.ts`; `apps/daemon/src/sharing/AGENTS.md`; `apps/desktop/AGENTS.md`.

**The change.** `connect-src` gains `https://*.ts.net:4319` and `wss://*.ts.net:4319`, and nothing else changes:
`img-src` stays `'self' data:`. The goal's text names the sources without a port; a CSP host source with no port
matches the scheme's default port only, and sharing answers on 4319. A port wildcard is refused on purpose: it
would let the window call any `ts.net` host on the internet, other people's Funnel hosts included, and Funnel
can't serve 4319 (the index's call 1, the coordinator's ruling). `SHARE_PORT_DEFAULT` in `@10db/contracts` is
the same number; `window-csp.test.ts` checks the two agree. `tauri.dev.conf.json` carries no policy of its own.

**Implements:** the directive and `windowConnectSrc`, quoted at the end of this card.

**State-table rows:** none.

**Already answered on main, so not built:** the share listener's Origin list has `tauri://localhost` and
`http://tauri.localhost` (`sharing-service.ts`), and "Serve facts" in `sharing/AGENTS.md` records that serve
forwards `Host` as the client sent it and passes `Origin` unchanged. What is left unknown is the origin a real
WKWebView sends; write that one line in `sharing/AGENTS.md` as "not yet checked against a built app", not as a fact.

**Tests.**

- Extend `window-csp.test.ts` with the directive's exact sources, so a widened policy fails: `'self'`, `ipc:`,
  `http://ipc.localhost`, loopback http and ws, and the two tailnet sources on 4319.
- Extend `window-csp.spec.ts` (the flow exists): a document served with the window's `connect-src` plus what
  Vite's dev page needs. A fetch to `https://mac.e2e.ts.net:4319` raises no `connect-src` violation (it fails on
  the network, which is fine); a fetch to `https://mac.e2e.ts.net` (443), to `https://mac.e2e.ts.net:8443`, to
  `https://example.com` and to `http://192.168.0.1` each raise one.
  Wait on the violation events by condition, as the image test does.

`Value: protects=the window reaches loopback and tailnet names only; fails_when=connect-src gains any other
source or a tailnet port other than 4319; why_new=security (the window's allowed origins); no_claim=that a
real WKWebView's request is accepted by a real share listener`.

**Spec:** "4.1 Host and Origin allowlists", "12. Unknowns" (the first).

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```text
// apps/desktop/src-tauri/tauri.conf.json: the whole connect-src directive
connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:* ws://127.0.0.1:* https://*.ts.net:4319 wss://*.ts.net:4319
// apps/desktop/window-csp.ts
export function windowConnectSrc(csp: string): string; // beside windowImgSrc, read from the same config
```
