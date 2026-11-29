# Task 8: the deploy script, the setup guide, the docs, and the live road check

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Feature. Track B, last of all: every
other task is merged. It can run while R2a is planned. R0 settled unknown 3 (a Worker's fetch through the tunnel:
5 MB, a stream and server-sent events) and unknown 5 (CPU), so no failed check here stops the run: a failure is
R1's own code, fixed on this card or reported with its cause.

**Files.**

- New: `apps/router/scripts/deploy.ts` (about 150 lines); `apps/router/wrangler.jsonc` (the routes, if they are
  not passed on the command line); `apps/router/AGENTS.md`.
- New: `docs/review-router-setup.md` (the guide; `docs/slack-app.md` is the precedent for a setup guide).
- `docs/security.md`, `docs/architecture/03-trust-boundaries.md` §4, `apps/daemon/AGENTS.md`, the spec
  (`docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`).

**The deploy script.** `node apps/router/scripts/deploy.ts --account <id> --domain <name>`.

- Reads the deploy token from the login Keychain (service `cloudflare-review`, account `api-token`) and passes
  it only in the environment of the `wrangler` child and of its own API calls. It is never printed, written or
  kept. This script is the only code in the repo that reads a Cloudflare API token.
- Makes the two DNS records the Worker's hosts need when they are missing: `*` and `control`, proxied, pointing
  nowhere (`AAAA 100::`). Deploys with the one route `*.<domain>/*` on the zone, and
  no other: never a route that carves the tunnel's name out (index, Global Constraints). Check both against the
  `cloudflare-docs` MCP server.
- Sets `LABEL_KEY`, `SESSION_KEY` and `SETUP_KEY` only when the Worker has none (`wrangler secret list`), each 32
  random bytes, and prints the setup key once. `--rotate <name>` replaces one.
- `CF_API_TOKEN`: the narrow token (Keychain account `router-token`) when it exists; otherwise the deploy token,
  with a printed warning that Test will show "wide token" until the narrow one is set (spec, "The hand-over").
- Prints the router's address (`https://control.<domain>`) last.

**The live road check.** After the deploy:

1. `TENDB_LIVE_REVIEW_ROUTER=https://control.<domain> TENDB_LIVE_REVIEW_SETUP_KEY=<key> pnpm --filter
   @10db/daemon exec vitest run test/review-road.live.test.ts` (task 7's). It connects, starts the pinned `cloudflared` under its profile, runs Test, fetches one cacheable path through two links and gets each
   link's own bytes, and disconnects, which deletes the tunnel.
2. Check Cloudflare is clean: no tunnel and no `t-*` record left. The Worker and its two records stay; they are
   the product.
3. **One click-through of the real card,** in the 10db Dev window on this checkout (the `10db-dev-window`
   skill): Connect This Mac with the address and setup key, Test, then Disconnect, with a screenshot of the
   connected card and of Test's result. It writes and removes the three items in the login Keychain, which is the feature. The Dev window shares that
   Keychain with the installed app: harmless tonight, because the app isn't connected, and the reason never to
   run this on a Mac whose app is. If the window can't be driven or a step is denied, say so; the builder does it in the morning.

| If                                                                                   | Then                                                                                     |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| the Keychain read, the deploy or a live call is denied by the permission system      | stop; report the command as blocked. A denial is final                                   |
| the Worker upload answers 403 again (R0's was cleared before this run) | stop; report the error's text and which account policy it names. Commit the script, the guide and the docs first |
| Test fails with `tunnel_down` and `cloudflared`'s log names a denied operation       | add the one allow the log names to `cloudflaredProfile`, rerun the Seatbelt test, try once more. Never `file-read*` on the home folder, never without the loopback deny |
| the cache check fails: a link gets another link's bytes, or an app counts fewer than two requests | **stop and report**, with the answers' headers (`cf-cache-status`, `age`, `cache-control`) and the docs' caveat that `no-store` is described for origins not hosted by Cloudflare. Never add a Cache Rule or any other zone setting to get past it |
| it passes | go on to the docs |

**The guide** (`docs/review-router-setup.md`), in the builder's order:

1. a Cloudflare account used for nothing else, and why (a tunnel token is account-wide);
2. the preview domain bought into it;
3. the deploy token. Workers Scripts and Cloudflare Tunnel are **account** permissions in their own policy
   (Account resources → the account); a zone-scoped policy silently leaves them out (R0 item 11). DNS and
   Workers Routes are zone permissions;
4. the narrow token for the Worker: Cloudflare Tunnel Edit on the account and DNS Edit on the preview zone,
   and nothing else: no Workers Routes, no Workers Scripts. It must not hold Account API Tokens Write, which the deploy token was given during R0 and
   no part of 10db needs. It is made first and stored under
   `router-token`. The wide one is never offered as the Worker's secret;
5. the deploy, the setup key it prints, Connect This Mac, Test, and what each of Test's warnings means;
6. the free plan: 100,000 requests a day. A password check takes 17 to 21 ms of CPU against a 10 ms limit;
   Cloudflare answered every one in R0, and if it stops, sign-ins with a password fail with error 1102, Test
   says so, and the $5 plan removes the limit;
7. rotation, as R1 offers it: Disconnect then Connect This Mac makes a new control token, tunnel token and door
   key at once. `deploy.ts --rotate SESSION_KEY` signs every reviewer out; `--rotate SETUP_KEY` prints a new
   one; `--rotate LABEL_KEY` ends every link and every Mac's connection, and the script says so before it does
   it. Rotating the door key alone (Rotate Door Key) is not built: a follow-up;
8. cleaning up by hand: how to delete a tunnel and its `t-` record that a failed Connect left in Cloudflare.

**The docs.**

- `docs/security.md`: the router, the tunnel and the door. What Cloudflare and the router see. **The LAN hole:
  `cloudflared`'s profile allows any host on port 7844,** so a device on the home network that listens there is
  reachable by a tunnel repointed from Cloudflare's side; loopback and every other port are closed; the
  follow-up is a forwarder outside the sandbox. The sandbox, not the tunnel's configuration, is the boundary.
  Whether the door is sandboxed (task 1's answer). No WebSockets yet.
- `03-trust-boundaries.md` §4 and `apps/daemon/AGENTS.md`: the three new modules, the protected reads, the
  routes only this Mac may call.
- **The spec, amended where R0 and this plan changed it,** so it reads true: §2.1 (the Worker answers `t-*`;
  the label and control-token tags), §2.3 (the profile as built, HTTP/2, the edge by address, no ingress on the
  Mac, how the token reaches the child), §2.4 (no WebSockets; unknown 9's answer; the picker's tag is R2b's),
  §4.6 (what a frozen connector does), §6 ("What 'nothing listens' means now": port 7844), §9 (R1's e2e as
  built, the road test and the live test), §10 (rows 1 to 10 and 16 with their results: R0's report for 1 to 8, tasks 1 and 5 for 9, 10 and 16).
- Cite a decision by path only once its file is on the branch (tasks 3, 4 and 5 write three).

**State-table rows:** none. **Tests:** none added; the live test is task 7's.

**Report.** Besides the usual: the live check's result line by line, what is left on the
Cloudflare account, and the follow-ups for the coordinator (the forwarder for port 7844; a loopback port for the door so WebSockets work; Rotate Door Key; a sandbox for
the door if task 1 fell back to a plain child).

**Spec:** "R0 and the first unattended run" (the hand-over, the stop rule); "2.3 `cloudflared`" (a dedicated
account); "9. Tests and docs" (R1's docs); "10. Unknowns" (rows 3 and 5, as R0 settled them).
