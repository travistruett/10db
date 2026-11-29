# Task 8: the deploy script, the setup guide, the docs, and the live road check

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Feature. Track B, last of all: every
other task is merged. It can run while R2a is planned. **This is the one card that stops and reports if the live
check fails.** Nothing is switched to the Fly relay: that spends money and is the builder's call.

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
  nowhere (`AAAA 100::`). Deploys with the route `*.<domain>/*` on the zone. Check both against the
  `cloudflare-docs` MCP server.
- Sets `LABEL_KEY`, `SESSION_KEY` and `SETUP_KEY` only when the Worker has none (`wrangler secret list`), each 32
  random bytes, and prints the setup key once. `--rotate <name>` replaces one.
- `CF_API_TOKEN`: the narrow token (Keychain account `router-token`) when it exists; otherwise the deploy token,
  with a printed warning that Test will show "wide token" until the narrow one is set (spec, "The hand-over").
- Prints the router's address (`https://control.<domain>`) last.

**The live road check.** After the deploy:

1. `TENDB_LIVE_REVIEW_ROUTER=https://control.<domain> TENDB_LIVE_REVIEW_SETUP_KEY=<key> pnpm --filter
   @10db/daemon exec vitest run test/review-road.live.test.ts` (task 7's). It connects, starts the pinned
   `cloudflared` under its profile, runs Test and disconnects, which deletes the tunnel.
2. Run Test's `/check` twenty times with `password: true` and count the 1102s: unknown 5's live number.
3. Check Cloudflare is clean: no tunnel and no `t-*` record left. The Worker and its two records stay; they are
   the product.

| If                                                                                   | Then                                                                                     |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| the Keychain read, the deploy or a live call is denied by the permission system      | stop; report the command as blocked. A denial is final                                   |
| the Worker upload answers 403 again (R0's was cleared before this run) | stop; report the error's text and which account policy it names. Commit the script, the guide and the docs first |
| Test fails with `tunnel_down` and `cloudflared`'s log names a denied operation       | add the one allow the log names to `cloudflaredProfile`, rerun the Seatbelt test, try once more. Never `file-read*` on the home folder, never without the loopback deny |
| the Worker's fetch of `t-<install>.<domain>` doesn't reach the tunnel (the Worker's own route answers it, or Cloudflare refuses a fetch of its own zone) | **stop and report**: the status, the `cf-ray`, what the Worker got. This is the rest of unknown 3; R1 assumed a Worker's fetch of its own zone goes to the origin |
| it passes                                                                            | record it in the spec's §10 (rows 3 and 5) and go on to the docs                          |

**The guide** (`docs/review-router-setup.md`), in the builder's order:

1. a Cloudflare account used for nothing else, and why (a tunnel token is account-wide);
2. the preview domain bought into it;
3. the deploy token. Workers Scripts and Cloudflare Tunnel are **account** permissions in their own policy
   (Account resources → the account); a zone-scoped policy silently leaves them out (R0 item 11). DNS and
   Workers Routes are zone permissions;
4. the narrow token for the Worker (tunnels, and the preview zone's DNS), made first, stored under
   `router-token`. The wide one is never offered as the Worker's secret;
5. the deploy, the setup key it prints, Connect This Mac, Test, and what each of Test's warnings means;
6. the free plan: 100,000 requests a day, and that a password check can run over its 10 ms CPU limit (error
   1102), which the $5 plan removes;
7. rotation: each of the four secrets alone; Disconnect.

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
  built, the road test and the live test), §10 (rows 1 to 10 and 16 with their results).
- Cite a decision by path only once its file is on the branch (tasks 3, 4 and 5 write three).

**State-table rows:** none. **Tests:** none added; the live test is task 7's.

**Report.** Besides the usual: the live check's result line by line, the count of 1102s, what is left on the
Cloudflare account, and the follow-ups for the coordinator (the forwarder for port 7844; a loopback port for
the door so WebSockets work; a sandbox for the door if task 1 fell back to a plain child).

**Spec:** "R0 and the first unattended run" (the hand-over, the stop rule); "2.3 `cloudflared`" (a dedicated
account); "9. Tests and docs" (R1's docs); "10. Unknowns" (rows 3 and 5, and "If R0 fails on 1 to 4").
