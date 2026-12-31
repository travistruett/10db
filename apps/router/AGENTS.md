# apps/router

The review router: a Cloudflare Worker and one SQLite-backed Durable Object per install (`Install`), the only
part of the review loop that runs off the Mac. Spec: `~/Agents/notes/10db/specs/2026-11-28-10db-review-loop-design.md`
§2.1, §2.2, §3.2, §4.1, §4.6 and §5. Built: the control API, the reviewer's side and the stand-in.

- **The order of checks is the security** (`worker.ts`): the host by name (`hosts.ts`), then the label's tag or
  the control token's (`label.ts`, HMAC under `LABEL_KEY`), and only then a Durable Object. Every other host,
  the tunnel's own `t-<install>` included, gets "This link has ended" with no object touched and no fetch made.
  A control token's tag is 16 base32 characters, a label's 8: the contract's token pattern takes 16 to 64.
- **The object is asked only to** enter, refresh a token, take a Send, answer state, mint and spend a ticket,
  hand the Worker the door key, and serve the control calls. Its tables are in `install-store.ts`; times are
  unix milliseconds. Control answers cross the RPC as JSON text (`control-answer.ts`): an RPC type of `unknown`
  is `never`.
- **Enter** compares the secret's SHA-256 in constant time first; only a right secret reaches PBKDF2 at 100,000
  (`decisions/2026-11-28-a-links-password-is-checked-at-100000-pbkdf2-iterations-on-the-free-plan.md`). It runs
  inside `blockConcurrencyWhile`, so a wrong password's wait (1, 2, 4 … at most 30 s) can't be raced past.
  A link keeps at most 20 sessions and a session 8 unspent tickets (`REVIEWER_CAPS` in `install-reviewer.ts`);
  past either the least recently used goes, so a leaked link can't grow the object. A token never outlives
  its link's expiry.
- **The proxy** (`app-proxy.ts`) checks the session token with no storage read; an expired one goes to the
  object to be refreshed for the live generation. It takes out every `x-10db-*` header and the router's own
  cookies, signs, and fetches `https://t-<install>.<domain>` with `cache: 'no-store'` (`door-request.ts`, which
  every fetch of the tunnel goes through); only the Worker calls it. A Durable Object's fetch of the tunnel's name
  comes back in through the front door to the router's own route and gets "This link has ended" (seen live), so
  the object hands the check's `hello` back to the Worker (`ControlAnswer.hello`) and the shell's Send leaves the
  mail hint to the Worker. Only the head is timed (4 s); a timeout, 502 or 530 is the asleep page. No `/__10db/*` path but `open`, the asleep page's own script and `GET /__10db/picker.js` (exactly so, signed
  under the session like an app path) is served on the app's host, in any spelling: the guard decodes escapes, collapses slashes, resolves dot segments and ignores case. The door
  key is kept per isolate for 60 s; the door's own 401 (it carries `DOOR_REFUSED_HEADER`) under a cached key
  asks the object again and, when the key changed and the request has no body, sends once more, so a rotation
  doesn't wait out the cache. An app's 401 is streamed as it is, with no object read, and the mark is removed
  from every answer the Worker sends.
- **Origins** come only from `DOMAIN`, `CONTROL_HOST`, `PUBLIC_SCHEME` and `PUBLIC_PORT` (`env.ts`); an empty
  variable takes its default. The shell's three POSTs need its exact `Origin`; an unknown `v` from the shell
  answers the reload page (409).
- **A switch says what a click on the app does.** Browse uses the app; Select picks what a note is about and stays
  on for the next one, until Browse, Esc or a Send that leaves nothing. A pick made with words still in the box adds them
  as the last pick's note first. It never moves, and Select also shows on the
  app itself (a frame round it, a hint that fades), since a click that does nothing in the app reads as a broken
  app. Both lie over the frame and let clicks through, so neither changes the app's size.
- **At 760 px and under** the app has the whole screen and the panel is a bar with the switch and one button that
  opens it as a sheet (`panel-open`). Either side of the switch closes the sheet, since the page must be in sight,
  and a pick opens it again. A shell change reaches reviewers with the deploy, not with an update of 10db, and the
  picker with the update, so each works with an older one of the other; Settings says so until then.
- **The shell's files** are the module `10db:shell-assets`, declared in `src/shell-assets.d.ts` and built from
  `src/shell/` by `scripts/build-shell.ts` (into `dist/shell/assets.js`, which `wrangler.jsonc`'s alias names,
  or in memory for the stand-in). `shell.html` takes `%APP_ORIGIN%`, replaced per link. `src/shell/` has its own
  tsconfig with the DOM.
- **The shell** (`src/shell/`): no framework, no inline script, no `style=` attribute (`style-src 'self'`),
  nothing in `localStorage`; every node it adds is built and filled with `textContent`. It imports the
  contracts by `import type` only, except for the fragment codec; `build-shell.ts` resolves that package-root
  import to the dependency-free `review-fragment.ts` leaf (its constants are typed `typeof REVIEW_V` and the
  like, so they can't drift), so zod never ships to the browser: the Worker validates, and `shell-calls.ts`
  checks `v` and reads each value as text. The link's secret is the fragment's `s` (`#s=<secret>`), with
  legacy raw fragments still read, and cleared before any
  request; a page reload has no fragment and resumes from the session cookie. Sign-out is seen from the
  shell's own `state` 401, never from a page inside the frame: the router's plain pages send
  `frame-ancestors 'none'`. A frame load counts as awake once it sends no asleep message for 500 ms
  (`preview-frame.ts`). A Send's `sendId` is kept until the router answers.
  The shell believes no frame message: `preview-frame.ts` takes every one through one listener (the frame's
  window, the app's origin) and checks each field's type and length by hand (`readPickerMessage`), passing over
  the rest. The panel's Select, a half-written pick, and each draft's route and pick follow the
  plan's "shell's picker channel" table; picks live only in memory. A note's number
  is its badge's: `badged` mirrors the picker's own list, so a page load, which leaves no badge, takes the numbers away. A note with a pick carries the pick's
  route, a words-only note the last `route` message from this frame. Without a reported route send the reserved
  `REVIEW_ENTRY_PATH` marker so the daemon can label the opening page as an estimate. Run it by hand against the stand-in, with an install whose door socket serves a page.
- **Cloudflare's API** (`cloudflare-api.ts`): an install's tunnel, its one-rule ingress, its CNAME and token,
  each undone on a failure. Shapes are from Cloudflare's docs, not memory. Every failure (no answer, a wrong
  shape) is a `CloudflareApiError`; a failed delete keeps the install's ids, and a failed undo answers 502
  naming what is left in the account. The object's tables are made again after `DELETE /install` wipes it.
- `wrangler.jsonc` has no route, no Custom Domain and no `global_fetch_strictly_public` flag. The deploy
  script adds the one route, `*.<DOMAIN>/*`, and fills the empty variables; the four secrets (`LABEL_KEY`,
  `SESSION_KEY`, `SETUP_KEY`, `CF_API_TOKEN`) are set with `wrangler secret`, never in a file. The
  compatibility date stays at 2024-11-11 or later, where `cache: 'no-store'` on a fetch works.
- **The deploy** (`scripts/deploy.ts`, `node apps/router/scripts/deploy.ts --account <id> --domain <name>`;
  the builder's steps are `docs/review-router-setup.md`) is the only code in the repo that reads a Cloudflare
  API token: the login Keychain's `cloudflare-review`/`api-token`, passed only in the environment of the
  `wrangler` child and in its own API calls. It makes the proxied `AAAA 100::` records `*` and `control` when
  missing, deploys with the one route, sets each of the three keys only when the Worker has none (`--rotate
  <name>` replaces one) and sets `CF_API_TOKEN` to `router-token` when stored. Without one it leaves the token the
  Worker has, and only a first deploy falls back to the deploy token, with a warning. It prints the setup key only when it makes one.
  `--update` is the deploy from `main` (`.github/workflows/review-router.yml`): the token comes from the environment, and
  since its log is public it touches no key and refuses a router that lacks one.
- **The build** (`scripts/router-build.ts`, `GET /build`): a digest of the built shell and the Worker's own minified code,
  with the checkout's commit time, carried in the `10db:shell-assets` module so every deploy has it. The daemon compares it
  with its own (`apps/daemon/src/review-links/shipped-router.ts`). `@10db/contracts` and zod are left out on purpose: the
  Worker's bundle holds all of the contracts, so a digest over it moved with most changes to 10db. A change that reaches
  reviewers through the contracts or `wrangler.jsonc` alone therefore isn't noticed. A new fact about the router goes in a call of its own or
  in `/build`, never in `/check`: its answer is strict, so an older 10db would fail its Test.
- `wrangler`, `miniflare` and `workerd` are pinned together: `miniflare` at the version this `wrangler`
  depends on, so one `workerd` runs in `wrangler dev` and in the tests. `workerd`'s install script is allowed
  in `pnpm-workspace.yaml`.
- **The stand-in** (`test/standin.ts`, run by `pnpm --filter @10db/router standin`, which prints one JSON line
  with `url` and `setupKey`): the bundled Worker under Miniflare (`convertV4MiniflareOptions`) on a loopback
  port, `DOMAIN=review.localhost`, Cloudflare's API from memory (`test/cloudflare-standin.ts`, recording each
  ingress) and a tunnel fetch sent to the ingress's Unix socket over HTTP/1.1.
  Nothing in `src/` knows about it. `test/` and `scripts/` run on Node and import with `.ts` extensions.
- `test/router.test.ts` is the router's permissions test (spec §9). It reads Miniflare's persistence folder to
  see that a bad tag makes no object. There is no streaming test: the road test and the live check run it.
