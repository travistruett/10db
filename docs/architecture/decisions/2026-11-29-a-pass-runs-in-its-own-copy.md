# A UI Workbench pass runs in one copy of its own, never in Your folder

- **Date:** 2026-11-29
- **Supersedes:** W9 ("Your folder is the pass's") in `decisions/2026-11-09-a-pass-has-a-batch-of-its-own-kind.md`,
  and `decisions/2026-11-10-a-closed-pass-settles-once-its-work-is-in-the-base.md`
- **Amends:** `decisions/2026-11-09-a-pass-has-a-batch-of-its-own-kind.md` (the batch, its start and the dirt),
  `decisions/2026-11-10-a-pass-may-stack-on-a-closed-unsettled-pass.md` (the stacked pass's copy starts at the
  closed pass's tip), `decisions/2026-11-15-a-chat-writes-under-the-folder-hold-and-10dbs-writers-keep-it-alone.md`
  (a pass is no holder of Your folder), `decisions/2026-11-09-abandon-pass-puts-unsigned-pages-back.md` and
  `decisions/2026-11-14-abandon-pass-deletes-unsigned-pages-work.md` (nothing is put back into Your folder),
  `decisions/2026-11-10-a-pass-gates-what-its-pull-request-holds.md` (the gate in Your folder at the close becomes
  the gate in the copy), and `~/Agents/notes/10db/specs/2026-11-24-10db-local-copy-landing-design.md` §4 (a pass's
  batch carries a copy id read from the pass, not a journal row)

## Decision

Spec: `~/Agents/notes/10db/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §3, §4, §6, §9.

- A pass's batch has a worktree, cut with the worktree code Board copies use (`cutWorktree`'s steps,
  `seedAndInstall` with the lockfile's template), on the pass branch, at `origin/<base>` for a pull request
  project with `origin`, else `refs/heads/<base>`, or at the tip of the closed, unsettled pass it stacks on. Every
  lane of the pass works there (`checkoutOf`), its claims scoped to the batch.
- One copy per pass, not per page. There is no fallback to Your folder.
- The pass has a copy id (`passes.copy_id`, `copyIdOf(batchId)`), handed to every command run for it through
  `copyIdForBatch`, and a copy state (`making`, `setting_up`, `starting`, `putting_back`, `ready`, `failed`, `retiring`,
  `gone`). Pages take messages only while it is `ready`, and once `ready` the copy never leaves it while the
  pass is open: an app that stops is a header notice, and pages, Close and Discard go on.
- A pass starts from the base, not from what Your folder holds: unpushed commits, another checked-out branch and
  uncommitted edits are not in it.
- Only the open's write runs in the project's delivery queue; the cut runs in the copies' cut queue, and the app
  and the setup in no delivery queue. The project's teardown command is pinned on the pass at the open's write.
- Nothing about Your folder refuses, delays or holds an open: no folder check, no `whenBusy`, no dirt record
  (`pass_dirt` and its ref go), no return to a branch, no wait for a pass on any other task (W9 goes).
- A closed pull request pass settles when its pull request merges. The Move card and the realign go.
- The copy is retired when the pass is `CLOSED` or `ABANDONED`: its app stops, its pinned teardown runs, and
  `retireWorktree` removes it. The pass branch stays.
- The passes open when this ships are closed or discarded before the build starts; there is no hand-over.

## Why

R2b's QA ran a pass in `~/Projects/10db`, whose `node_modules` was older than its lockfile after pulls (#1064
added `@tauri-apps/plugin-autostart`): every page failed with a Vite import error and every picture was white.
10db never installs into Your folder, and its sandboxed install uses a store of its own, so a pass in the folder
can't fix that itself. A copy gets the template install, its own app and pictures from it, all built for Board
copies. Moving the pass out of the folder also removes what existed only because it shared the folder: the dirt
record, the folder checks, W9's wait for every other task, D8 and the Move card.

Turned down: a copy per page (each page would need its own app and database, and pages share code a pass lands
in one branch); keeping Your folder as a fallback (two lifecycles to keep correct, and the fallback is the
failure we are removing); handing open passes over to copies (the only open passes are the builder's tests).
