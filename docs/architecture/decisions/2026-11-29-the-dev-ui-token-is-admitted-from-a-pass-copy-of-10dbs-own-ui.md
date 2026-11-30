# The read-only dev UI token is admitted from a live pass copy of 10db's own UI

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-11-10db-runs-the-preview-while-a-pass-is-open.md` (Open Page's hand-off) and
  `decisions/2026-11-12-the-pictures-browser-reads-the-daemon-for-10dbs-own-ui.md`

## Decision

When a project's app address has the dev UI origin (`TENDB_DEV_UI_ORIGIN`), the address of a live pass copy of
that project is treated as the dev UI origin too, for as long as the pass is live: the daemon's CORS answers it,
Open Page hands it the read-only dev UI token in the fragment, and the pictures browser may read the daemon for
its shots. The token stays read-only (`screens/dev-ui-access.ts`). No other project's copy gains anything.

## Why

10db's own UI in a pass copy serves on a port 10db picks, so it can't be the one origin the builder opted in,
and without the daemon it renders nothing. The opted-in origin already serves code agents may be editing, and
gets only this read-only token for that reason; the copy's server is the same kind of code, started by 10db on
loopback, so it gets the same token and nothing more.
