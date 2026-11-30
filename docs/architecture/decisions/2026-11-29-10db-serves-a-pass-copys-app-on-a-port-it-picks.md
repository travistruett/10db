# 10db serves a pass copy's app on a port it picks, from a command it infers or the project's own

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-11-10db-runs-the-preview-while-a-pass-is-open.md` (where, on which address,
  and without Allow localhost), `decisions/2026-11-25-a-copys-pictures-come-from-its-own-app.md` (a pass page's
  pictures, its before included, come from the pass's copy; the copy app command is handed `PORT`),
  `decisions/2026-11-24-a-checkouts-env-file-answers-a-stat-but-not-a-read.md` (for the copy app run only)

## Decision

Spec: `docs/superpowers/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §5, §7.

- The preview module runs one app per live pass, in the pass's copy, at `http://127.0.0.1:<port>` on a free
  port 10db picks (the guest preview's `freePort`, preferring `passes.app_port`).
- What runs: the project's Copy App Command when set (it starts the app and prints the address); else a served
  command 10db owns: the preview command when it names `PORT`, else one inferred from the web package's dev
  script by a pure table over files at the start commit (Vite, Next, Astro, Nuxt, webpack, react-scripts, or
  `PORT` alone), saved to the preview command with a line in Activity; else no app.
- `PORT`, `TENDB_APP_URL` and `TENDB_COPY_ID` are set last by 10db; `PORT` is not inherited.
- The run is the gate runner's, unslotted, under the gate sandbox, with loopback (bind and connect) whatever
  Allow localhost says, and Docker by the project's switch. The copy's `.env*` files that are tracked at the start
  commit and count as secret names are open for reading, with or without Docker; untracked ones stay closed.
- The preview hold for pictures outside a pass stays in Your folder, with `PORT` set to the app address's port.
- Healthy is the first page route answering below 500 within 3 minutes. The preview's notices name no command.

## Why

Zero setup: the builder starts a pass and it works. The preview command already says how the app runs, and the
dev script says how it takes a port; a pinned port (`apps/desktop/vite.config.ts:48`, `strictPort`) is overridden
by the framework's own flag, as 10db's e2e already does. Loopback is what a server needs, a review link's guest
server already gets it unconditionally (`apps/daemon/src/review-preview/guest-run.ts:162-175`), and a switch the
builder must flip is setup. Lanes keep the switch. A tracked `.env*` file was committed and pushed by the
builder, so it is outside the Mac's secrets already, and the server process reads it, not a container, so the
Docker condition does not fit; an untracked one stays closed, since reading secrets is a hard limit.

Cost if wrong: with Allow localhost off, app code a page's agent wrote can connect to the builder's local
services (a dev database, another dev server) while the copy's app is served; the lane itself still can't. If
that proves too much, the grant narrows to binding its port, and a stack project's frontend then reaches its
backend only through the stack's own published port.

Turned down: a URL template or a port setting (the port is 10db's to pick, two passes may run); a `.10db/preview.json`
the builder approves (setup); copying Your folder's `.env` files into the copy (secrets).
