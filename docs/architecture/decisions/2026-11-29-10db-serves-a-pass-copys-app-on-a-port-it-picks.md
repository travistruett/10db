# 10db serves a pass copy's app on a port it picks, from a command it infers or the project's own

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-11-10db-runs-the-preview-while-a-pass-is-open.md` (where, and on which
  address), `decisions/2026-11-25-a-copys-pictures-come-from-its-own-app.md` (a pass page's
  pictures, its before included, come from the pass's copy; the project's app start command, where copies run their own app (`copyStartCommand`), is handed `PORT`),
  `decisions/2026-11-24-a-checkouts-env-file-answers-a-stat-but-not-a-read.md` (for the copy app run only)
- **Amended by:** `decisions/2026-12-07-one-app-command-per-intent-proven-in-a-copy.md`, for what the copy runs

## Decision

Spec: `~/Agents/notes/10db/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §5, §7.

- The preview module runs one app per live pass, in the pass's copy, at `http://127.0.0.1:<port>` on a free
  port 10db picks (the guest preview's `freePort`, preferring `passes.app_port`).
- What runs: the project's app start command, where copies run their own app (`copyStartCommand`), when set (it starts the app and prints the address); else a served
  command 10db owns: the preview command when it names `PORT`, else one inferred from the web package's dev
  script by a pure table over files at the start commit (Vite, Next, Astro, Nuxt, webpack, react-scripts, or
  `PORT` alone), saved to the preview command with a line in Activity; else no app.
- `PORT`, `TENDB_APP_URL` and `TENDB_COPY_ID` are set last by 10db; `PORT` is not inherited.
- The run is the gate runner's, unslotted, under the gate sandbox, with the project's Allow localhost and
  Docker switches and no grant beyond them; where Allow localhost is off, the builder is asked in place
  (`decisions/2026-11-29-a-setting-a-pass-needs-is-asked-for-in-place.md`). The copy's `.env*` files that are tracked at the start
  commit and count as secret names are open for reading, with or without Docker; untracked ones stay closed.
- The preview hold for pictures outside a pass stays in Your folder, with `PORT` set to the app address's port.
- Healthy is the first page route answering below 500 within 3 minutes. The preview's notices name no command.

## Why

Zero setup: the builder starts a pass and it works. The preview command already says how the app runs, and the
dev script says how it takes a port; a pinned port (`apps/desktop/vite.config.ts:48`, `strictPort`) is overridden
by the framework's own flag, as 10db's e2e already does. A tracked `.env*` file was committed and pushed by the
builder, so it is outside the Mac's secrets already, and the server process reads it, not a container, so the
Docker condition does not fit; an untracked one stays closed, since reading secrets is a hard limit.

Turned down: an implicit loopback grant for the copy's app (the builder ruled it out); a URL template or a port setting (the port is 10db's to pick, two passes may run); a `.10db/preview.json`
the builder approves (setup); copying Your folder's `.env` files into the copy (secrets).
