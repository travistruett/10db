# Checks run cached, at low priority, and one heavy run at a time on the Mac

- **Date:** 2026-12-08
- **Amends:** `2026-12-08-10db-checks-with-vite-plus.md` and `2026-12-04-lanes-and-gates-share-the-macs-cores.md`

## Decision

- **`vp run` caches three checks.** `vp run check` (`vp check --no-fmt --deny-warnings`), `vp run knip` and
  `vp run repo-tests` (`vitest run tests/repo/`) are tasks in the root `vite.config.ts`. Their cache inputs are
  every file of the tree except `node_modules`, build output, `.git`, the gate's logs and other checkouts, by glob alone
  (the tool's own read tracking is off: it added about 20 CPU-s to a first run and the glob already covers the tree), so a tsconfig, the lint config, the rule plugin in `tools/lint-plugin/`, a manifest or
  the lockfile each make a miss. `scripts/check-changed.mjs`, `scripts/gate.sh` and `pnpm lint` run them, so the
  pre-commit, pre-push, lane and gate repeats of one tree are hits. A failing run is never cached. What a file's content does not say is keyed in
  `cache.env`: `TENDB_TREE_KEY` (`scripts/tree-key.mjs`: a hash of the index, each file's mode and where a link
  points, which `check-changed`, the gate and `pnpm lint` pass), `TENDB_SANDBOX` and `CI`. The tasks pass the core
  budget's variables and `TMPDIR` through without keying on them; `**/.env*` is no input, since a sandbox cannot
  read one.
- **The cache is per checkout:** `node_modules/.vite/task-cache`, so a new worktree starts empty. CI turns task
  caching off (`run.cache.tasks` is `!CI`), and so does a run with no `TENDB_TREE_KEY`, such as a hand-run
  `vp run knip`, which would otherwise replay under a constant key: a fresh checkout has nothing to hit, and a stale hit there could
  hide a run.
- **Heavy runs are low priority and take one Mac-wide slot.** `scripts/heavy-slot.sh <command…>` makes the
  directory `~/.10db/run/heavy.lock` (`mkdir` is the lock; `holder` inside holds pid, start time and command),
  takes over a lock whose pid is dead, prints one line naming the holder while it waits, and gives up after an
  hour. On macOS the command runs under `nice -n 10 taskpolicy -c utility`. The gate, `make check-changed`
  and the e2e script (`prepare.ts` too, which clears the run's folder) go through it, and `make precheck`, the pre-push hook, takes low priority only
  (`--priority-only`) because a push must never wait behind a gate; a lane sandbox (`TENDB_SANDBOX=1`, which keeps the daemon's
  gate slots) and CI run as is. A command inside the slot sets `HEAVY_SLOT_HELD`, so nested ones do not ask again. Where `~/.10db/run` cannot be written (a Codex workspace-write sandbox) the command runs at low priority without the slot, after one line saying so. A holder is dead when its pid is gone or its recorded `ps` start time differs; one waiter at a time takes a dead lock over.
- **Oxlint and tsrs share `RAYON_NUM_THREADS`**, added to `CoreBudgetVariable` beside the six the core-budget decision lists; a `--threads=N` literal in a project's gate command, or a `RAYON_NUM_THREADS` in `.cargo/config.toml`, is a ceiling for it, as a Vitest one is. Neither has a variable of its own
  (only `--threads` and `--checkers` flags); the rayon variable cut a whole-repo `vp check` from 535% CPU to
  145%.
- **The e2e builds its UI once.** `prepare.ts` runs one development-mode `vite build` with `VITE_DAEMON_FACTORY`
  set; each worker's `vite preview` answers the page's connection request with that worker's daemon
  (`scripts/e2e-preview-connection.ts`), instead of each worker baking its own address and token into a build.

## Why

Each of these checks took seconds to minutes of several cores, and one change ran them three or four times: at
commit, at push, in the lane and in the gate. Hand-run gates from two sessions also ran at once, at the same
priority as the builder's apps.

A task cache keyed on the whole tree is the safe one. The price is a miss on any change; the cost of a
wrong hit would be a broken tree that passes.
