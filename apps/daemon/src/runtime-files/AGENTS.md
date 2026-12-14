# apps/daemon/src/runtime-files

- `<data dir>/agent-skill-token` (0600) is the 10db-task skill's own bearer token, made fresh at each start beside
  `ui-token` and before `daemon.json`. Only the skill's CLI reads it, never the window; the daemon holds a call with
  it as the `agent_skill` principal, an agent's and never the builder's
  (`docs/architecture/decisions/2026-12-01-the-agent-skill-has-its-own-token.md`).
- `daemon.json`'s `mailbox` names the skill's file mailbox (`agent-skill/mailbox.ts`), or null when it could not
  be opened. It is nullable with a default so a file an older daemon wrote still parses.

- 10db's own dev UI (same decision): with `TENDB_DEV_UI_ORIGIN` set, `/health` names the origin and the API takes a
  second, read-only token (`runtime-files/dev-ui-token.ts`: `<data dir>/dev-ui-token`, 0600, kept across restarts),
  allowed only the GETs `screens/dev-ui-access.ts` names as reads (deny by default; `api/render-reads.test.ts` fails
  on a GET named neither way). `GET /dev-ui/connection` hands it out over the app's own token only, for Open Page.
