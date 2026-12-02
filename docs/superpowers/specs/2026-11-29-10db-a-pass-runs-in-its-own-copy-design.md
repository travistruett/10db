# 10db: a UI Workbench pass runs in its own copy

**Status:** designed on 2026-11-29, not built. The builder approved the brief in chat, and ruled on the two
calls review added: the pass starts from the base (confirmed), and the copy's app gets localhost only through the
project's Allow localhost, asked for in place (§7.1).
**Amends:** `2026-11-09-10db-workbench-design.md` (sections named in §2) and
`2026-10-29-10db-task-placement-design.md` (Your folder is no longer where a pass runs).
**Keeps:** `2026-10-25-10db-lane-sandbox-design.md`. **Reuses** `2026-11-24-10db-local-copy-landing-design.md`'s
`promoteFastForward` and classifier (§6.4) and amends its §4: a pass's batch also carries a copy id, read from
the pass, not a journal row (§3).
**Decisions:** `decisions/2026-11-29-a-pass-runs-in-its-own-copy.md`,
`decisions/2026-11-29-a-setting-a-pass-needs-is-asked-for-in-place.md`,
`decisions/2026-11-29-10db-serves-a-pass-copys-app-on-a-port-it-picks.md`,
`decisions/2026-11-29-a-copy-setup-session-works-out-a-stacks-copy-app-and-saves-it.md`,
`decisions/2026-11-29-a-pass-with-nowhere-to-merge-lands-like-a-local-copy.md`,
`decisions/2026-11-29-open-in-editor-opens-a-passs-copy-in-the-builders-editor.md`,
`decisions/2026-11-29-the-dev-ui-token-is-admitted-from-a-pass-copy-of-10dbs-own-ui.md`.
**Plan:** `docs/superpowers/plans/2026-11-29-pass-runs-in-its-own-copy.md`.

## Brief

**What changes for you.** A Workbench pass gets one copy of the repository for the whole pass, and every page's
agent works there. Your folder is never switched, held or dirtied by a pass, so you can keep working in it, and
Board tasks run there as usual while a pass is open. You start a pass and it works, with nothing to set up:

- 10db starts the copy's app itself, on a free port it picks, from what it already knows (the preview command)
  or what the repository says (the dev script: Vite, Next and the rest, or `PORT`).
- Packages come from the same template Board copies use, so a copy never inherits a stale install.
- Pictures and Mark Up Page sign in with the project's dev login, in the copy's app.
- For an app with a database or Docker stack (Ampsio), the first pass reads the repository and works out how a
  copy gets its app and database, saves that to the project's settings, and tries again from what failed if the
  first try doesn't come up. You see "Setting up copies for Ampsio…" while it works. It never waits on you.
- If the app can't run in a copy, the start page says so in a sentence, says what 10db tried, and offers Try
  Again. It never shows you a command to type.
- **Open in Editor** in the pass header opens the copy's folder in your editor, for the rare hand edit.
- Open PR, commits and Merge work as now; the copy is removed when the pass closes or is discarded.

**What it buys.** A pass can no longer break because Your folder's install is older than its lockfile (the R2b QA
failure: every page failed with a Vite import error and white pictures). You and a pass stop competing for one
folder, and Board work no longer waits for a pass.

**What could go wrong, and how we'd know.** (1) 10db guesses the app's start wrong for a project: the start page
names what it tried, and the dry run on 10db, orgtools and Ampsio (the last task) must start a pass in each with
no setup before this ships. (2) A copy per pass costs disk and memory (a node_modules clone, a second dev server,
for a stack project maybe a second database): the dry run measures each and the plan records the numbers. (3) A
pass closing on a Commit Directly project now lands into Your folder like a Board copy does: if you have edits in
the same files, the close waits and says which files, as Board copies already do.

**Calls you might disagree with.**

- One copy per pass, not per page. No fallback to Your folder.
- A pass starts from the base branch (`origin/main` for 10db and orgtools, `build` for Ampsio), not from what Your
  folder holds: unpushed commits, another branch you have checked out and uncommitted edits are not in the pass's
  app or pictures.
- A copy's app needs Allow localhost to serve. Where it is off, the start page asks you in one line, with Turn
  On Allow Localhost and Start; work you didn't start yourself skips and leaves one Inbox item with the same
  button. You never go to Settings (§7.1).
- The open passes you are testing with are closed or discarded when the build starts (you authorised this).
- Move to a Separate Copy for a page that asks for a lockfile or migration change goes: in a copy that change is
  just allowed (§9).

**What we need from you.** Nothing.

---

The rest is for agents. "Built" facts cite the code on `main` at `b2968072f`; everything else is designed here.
Principle: the builder never runs a raw command (10db Knowledge `product.no-raw-commands`); 10db runs it and
says what it is doing when it takes more than a couple of seconds.

## 1. What is built that this rests on

| Piece                    | Built                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A pass's batch           | One batch per pass with no worktree, OPEN from the start (`decisions/2026-11-09-a-pass-has-a-batch-of-its-own-kind.md`); the pass branch is made at Your folder's HEAD with the folder's dirt recorded (`apps/daemon/src/delivery/pass-open.ts:350-360`, `Git.openPassBranch`, `apps/daemon/src/git/git.ts:2749`).                                                                       |
| Where a run works        | `checkoutOf` is the batch's worktree when it has one, else the project's checkout (`apps/daemon/src/delivery/checkout.ts:20-29`); claims of a batch with a worktree are scoped to it (`:52-65`); every live worktree is in every sandbox's deny list (`:73-80`).                                                                                                                         |
| A worktree cut           | `cutWorktree` (`apps/daemon/src/delivery/worktree-cut.ts:54-60`) makes a locked worktree at `worktreePathFor` (`worktree-path.ts:26-37`), then `seedAndInstall` (`worktree-prepare.ts:21-130`) clones `node_modules` from the lockfile's template (`decisions/2026-11-17-a-copys-node-modules-is-cloned-from-a-template-made-once-per-lockfile.md`). A CUTTING row is recut at start-up. |
| Retiring a worktree      | `retireWorktree` removes a finished batch's worktree, saving leftovers first (`worktree-cleanup.ts:70-76`); `retireCopy` runs a pinned teardown in a scratch worktree before it (`copy-retire.ts:52-67`, `copy-teardown-run.ts:9-22`).                                                                                                                                                   |
| The copy id              | `TENDB_COPY_ID` comes only from a local copy's journal (`delivery/copy-id.ts`, `copyIdOf` at `packages/db/src/store/local-copies.ts:18`) and is applied last by `withCopyId` (`apps/daemon/src/sandbox/command-env.ts:13-21`).                                                                                                                                                           |
| The preview              | `startPreview`'s `launch` runs `previewCommand` in the project's folder (`apps/daemon/src/preview/preview.ts:286-336`, `repoPath` at `:317`) at `project.appUrl`, only with Allow localhost (`:391`); its notices name the command (`:252`).                                                                                                                                             |
| A copy's pictures        | `copyAppCommand` runs in a local copy's folder, at most 120 s, and its last line is the address (`apps/daemon/src/pictures/copy-app.ts:15`, `:28-38`, `:41-106`); `resolveSite` uses it for every picture but a before (`pictures/pictures.ts:713-740`); `copyOfTask` reads local copies only (`pictures/copy-task.ts:26-33`).                                                           |
| A free port              | `freePort` in the guest preview (`apps/daemon/src/review-preview/guest-preview.ts:230-254`); the guest server always runs with loopback (`review-preview/guest-run.ts:162-175`).                                                                                                                                                                                                         |
| Env in a sandbox         | Only allowlisted names pass (`packages/contracts/src/sandbox-env-names.ts:10-50`; `PORT` is not one); the gate builds its env at `apps/daemon/src/sandbox/gate-sandbox.ts:356-366`; a `.env*` file is closed to every sandboxed command unless `dotEnvReadable` opens it (`:377-387`, `apps/daemon/src/sandbox/AGENTS.md`).                                                              |
| W9                       | `passHoldsFolder` (`packages/contracts/src/passes.ts:66-68`) drives placement (`apps/daemon/src/placement/propose.ts:62`, `delivery/start.ts:662`), the scheduler's wait notice (`scheduler/scheduler.ts:224-231`) and the folder hold's pass holders (`folder-hold/hold.ts:185-195`).                                                                                                   |
| The dirt                 | `pass_dirt` (`packages/db/src/schema.ts:2442-2455`), `refs/10db/passes/<pass>/dirt`, and the watcher's `accountedAt` (`apps/daemon/src/watcher/watcher.ts:776-778`).                                                                                                                                                                                                                     |
| The close                | Steps 2-8 (`apps/daemon/src/pass/close.ts:291-301`; `CloseStep`, `packages/contracts/src/passes.ts:318-327`), step 7 being D8's fast-forward of the return branch (`pass/fast-forward.ts:7-9`).                                                                                                                                                                                          |
| Landing into Your folder | `Git.promoteFastForward` and its outcomes (`apps/daemon/src/git/git.ts:211-233`, `:3817`).                                                                                                                                                                                                                                                                                               |
| Opening a Mac app        | `/usr/bin/open -a` with a plain failure (`apps/daemon/src/takeover/opener.ts:30-44`).                                                                                                                                                                                                                                                                                                    |

## 2. What this amends in the Workbench spec

- **§1 Intent**, its paragraph "The app is seen where it already runs…" and the anti-goal "10db starting,
  restarting or stopping the builder's dev server": superseded. The app is seen in the pass's copy, served by 10db.
- **W3** (the app on its normal port): the copy's app on a port 10db picks. **W9**: superseded, nothing waits for a
  pass. **W20** (separate copies get previews later): superseded for passes.
- **§5.1 Opening**: superseded by §4 here. Steps 2-4 (return branch, branch at HEAD, the dirt) are gone; step 5's
  "commits ahead of the base" is gone; step 6's claims stand, scoped to the copy.
- **§5.3 Other work in the folder**: superseded. The stacking table stands, with B's copy cut at A's tip (§4.1).
- **§5.4 Closing**: steps 4-5 and D8 change (§6). **§5.5**: the batch now has a worktree (§3).
- **§6.4 The builder's hand edits**: unchanged in kind; they are made in the copy (Open in Editor) and the watcher
  reads the copy.
- **§8.2**: the preview is the copy's app (§5). **§8.4**: the hazard trigger goes (§9); the preview trigger stays.
- **§10 Screenshots**: a pass page's pictures, its before included, come from the copy's app (§5.5).
- **§11 Data**: `pass_dirt` goes. **§12 Recovery**: the dirt rows and D8's rows go; §10 here replaces them.
- **§13 Security**: §7 here adds the copy app's run.
- **§17 Phase 2 and Phase 3**: built for a pass's copy by this spec, without `.10db/preview.json`.

## 3. The copy

One copy per pass: a git worktree of the project's repository, the pass's batch's `worktree_path`, at
`worktreePathFor(root, project, <pass branch>)`, made and removed by the worktree code that Board copies use. It
holds the pass branch checked out, so Your folder can't check that branch out, and nothing of the pass is in Your
folder. Its claims are scoped to the batch (`claimScopeOfBatch`), as every worktree batch's are.

A pass's copy has a copy id, `copyIdOf(batchId)`, stored on the pass (`passes.copy_id`) at the open's write, so
every command run for it (its lanes, gate, app, dev login, setup checks and teardown) gets `TENDB_COPY_ID` through
`copyIdForBatch`, which reads the pass's id when the batch has a `pass_id`. A project whose scripts are copy-aware
(Ampsio's `make migrate` and `make copy-teardown` name `amps_lane_<id>`) then acts on the copy's own database.

`PassCopyState`, on the pass (`passes.copy_state`, with `copy_problem` and `copy_tried` in plain words and
`copy_tail`, the failed step's masked last lines):

| State             | Means                                                                   | Pages take messages                    |
| ----------------- | ----------------------------------------------------------------------- | -------------------------------------- |
| `making`          | the worktree is being cut, seeded and installed                         | no: "Making the pass's copy…"          |
| `setting_up`      | the copy setup session runs (§5.3)                                      | no: "Setting up copies for <project>…" |
| `needs_localhost` | the app or the setup needs Allow localhost, which is off (§7.1)         | no: the one-line ask                   |
| `starting`        | the copy's app is starting (§5)                                         | no: "Starting <project>'s app…"        |
| `putting_back`    | joining tasks' saved work is put back, after any setup's restore        | no                                     |
| `ready`           | the app answers at `passes.app_url`, or the project shows no app (§5.1) | yes                                    |
| `failed`          | a step failed; `copy_problem` says what, `copy_tried` what 10db tried   | no                                     |
| `retiring`        | the pass closed or was discarded; teardown and removal run              | no                                     |
| `gone`            | the worktree is removed                                                 | no                                     |

A pass that is `OPEN` and has never reached `ready` shows on the Workbench's start page (§8), not the workspace;
only Discard is offered there. **Once a copy reaches `ready` it never leaves it while the pass is open**: an app
that stops or won't come back is the header's "The preview stopped" notice with Restart Preview (§5.4), and pages,
Commit, Open PR, Close and Discard go on, since none of them needs the app. The setup (§5.3) runs only before the
first `ready`. `retiring` and `gone` follow a close or a Discard.

## 4. Opening

`openPass` keeps its checks that are about the pass (a page area, the cap, the tasks, one open pass, pages that
don't overlap) and drops every check about Your folder: the unfinished shared batch, lanes in the folder, the
folder hold, a merge or rebase in progress, a detached HEAD and `returnBranchProblem`
(`apps/daemon/src/delivery/pass-open.ts:204-213`, `:223-235`, `:292-296`). So `PassOpenRequest.whenBusy`
(`packages/contracts/src/passes.ts:454`), `pass/pending-open.ts` and `pass/open-when-busy.ts` go: a chat's turn in
Your folder no longer holds up a pass.

### 4.1 Steps

1. **One write**, in the project's delivery queue: the pass (`OPEN`, `copy_state: making`, `copy_id`), its batch
   (`CUTTING`, `pass_id`, `worktree_path`, `base_sha` the start), the page tasks and their queued workstreams on
   the implement step, and their page claims scoped to the batch (claims of different scopes never conflict,
   `packages/db/src/store/claims.ts:58-81`, so a page never waits on a Board task in Your folder).
   `return_branch` is the project's base branch and `start_sha` the start. The project's `copyTeardownCommand`,
   when set, is pinned on the pass now (`teardown_command`, `teardown_sha` the start, the ref
   `refs/10db/copies/<batch>/teardown`), so anything a lane or the setup makes under the copy's id can be dropped
   even if the app never starts.
2. **The start.** A pull request project with `origin`: `origin/<base>` after a fetch, as a cut reads it. Local
   delivery, or no `origin`: `refs/heads/<base>`. A pass that stacks on a closed, unsettled pass (D24): that
   pass's branch tip (`stackTarget`, `delivery/pass-stack.ts`), so B shows A's work as it does now.
3. **The cut:** `cutWorktree`'s worktree steps, extracted from it (its refusal deletes a CUTTING batch, cancels
   its workstreams and raises a Board card, `worktree-cut.ts:90-105`, none of which fits a pass), for the pass's
   batch (branch at the start, locked worktree,
   `seedAndInstall` with the template), with the pull request checks only for a pull request project. Then the
   batch is `OPEN`.
4. **The app** (§5), and the setup when a stack is seen (§5.3), which restores the copy to its start when it ends.
5. **Saved work** of a joining task is put back into the copy (`pass/put-back.ts`, its repo the copy), last, so
   nothing after it resets the copy. Then `copy_state: ready`, `pass.changed`, and the pages take messages.
   No page lane launches before `ready`: the scheduler's pass launch reads the copy's state and branch
   (`scheduler/pass-launch.ts`, whose `folderOn` now reads the copy's HEAD), so nothing but the setup runs in the
   copy before then.

**Queues.** Only step 1's write runs in the project's delivery queue. The cut (step 3) runs as a worktree batch's
cut does, on `jobKey(batch, JobQueue.Cut)` (`apps/daemon/src/delivery/jobs.ts:14-20`), the queue every copy's
cuts share, never Your folder's. Steps 4 and 5 (the app, the setup) run outside every delivery queue, in the
preview module and the setup service, so a three-minute start or a twenty-minute setup holds no one's cut or ship.

A failure at 3 sets `copy_state: failed` with a sentence: "10db couldn't make a copy of <project>: <reason>".
Reasons are plain: the base branch is missing, the disk is full, the packages didn't install (with the
install's last lines behind Show More, never a command to run). Try Again (`POST /passes/:passId/copy/retry`)
runs from the failed step: a recut removes what the last try made first, as a refused cut does now.

## 5. The copy's app

### 5.1 What 10db runs, in order

1. **The project's Copy App Command** (`copyAppCommand`, `packages/contracts/src/entities.ts:792`), when set: the
   _started_ shape. 10db runs it in the copy with `TENDB_COPY_ID`, `PORT` and `TENDB_APP_URL`; it starts the app
   if it is not running, returns, and prints the address last (`pictures/copy-app.ts:28-38`). 10db asks it to
   serve on `PORT` and accepts any loopback address it prints that is not the daemon's or the project's own.
2. **Else the served shape:** a command that keeps running and serves on `PORT`, which 10db owns as the preview
   owns its process now (ledger, process group, restart budget). It is the project's `previewCommand` when that
   names `PORT`; otherwise 10db infers it (§5.2) and saves it to `previewCommand`, with a line in Activity: "10db
   set the preview command so each copy serves on its own port". A preview command that doesn't name `PORT` and
   can't be inferred is run as it is, with `PORT` set.
3. **Else no app:** no app address, no preview command, and no web package with a dev script. The pass opens
   with `copy_state: ready` and no `app_url`, as a pass with no app address opens now (the `no_app_url` lack).
   A pass of one in a project with no UI is this case. A project with an app address but no preview command and
   no web package with a dev script (the builder runs the app by hand) opens the same way, and the start line
   says "10db couldn't tell how to run <project>'s app in a copy, so this pass has no preview or pictures".

The run's environment is the gate's, plus three names set last (`withAppEnv`, beside `withCopyId`): `PORT`,
`TENDB_APP_URL` (`http://127.0.0.1:<port>`) and `TENDB_COPY_ID`. An ambient `PORT` never passes: `PORT` stays off
the inherited allowlist.

**The port** is picked with the guest preview's `freePort` (moved to `preview/free-port.ts`), preferring the
pass's last one (`passes.app_port`), so a restart keeps the address when it can. **The address** is
`http://127.0.0.1:<port>`; 10db passes a loopback host flag where the framework binds all interfaces by default.

**Healthy** means the first page route of the pass (else `/`) answers below 500 within 3 minutes of the start
(Next compiles on first load), read by the preview's probe, and, where the project has a dev login, the signed-in
load of that route stays on it. The pass's `app_url` is written then.

**A stack is seen** when the start commit has a compose file with a service whose build context or volume holds
the web package, or the project has an `appStartCommand`, or the served app answers but fails health (a 500, or
a signed-in load that lands on a sign-in page). Before the first `ready`: a stack seen and no Copy App Command
sends the pass to the setup (§5.3), before any served try when the compose rule matched; no stack seen and no
answer in 3 minutes (or the process exits) is `failed` (`app`).

The **preview hold** (`apps/daemon/src/preview/AGENTS.md`: an on-demand picture with no pass open, and a
Your-folder picture that finds nothing answering) stays as built: it runs `previewCommand` in Your folder at the
project's app address, now with `PORT` set to that address's port, so a preview command rewritten to name `PORT`
(below) serves where it always did.

### 5.2 Inferring the served command

Pure (`preview/serve-command.ts`, `inferServeCommand`), over files read at the start commit (the base, as the
Workbench setup reads settings, `decisions/2026-11-10-workbench-setup-suggests-settings-from-origins-base.md`),
never the copy's working tree, which lanes write:

1. **The web package** is the nearest folder holding a `package.json` with a dev script at or above the files of
   the pass's page areas (`amps/frontend`, `orgtools/frontend`, `apps/desktop`). Its package manager is the
   lockfile's beside it or at the workspace root (`pnpm-lock.yaml` → pnpm; npm, yarn and bun likewise).
2. **The script** is the one the preview command runs when it is `<pm> [--dir X] <script>` (10db's
   `pnpm dev:preview`), else `dev`, else `start`.
   With no page areas (a pass of one), the web package is the one at the root, else the only one with a dev
   script, else none (no app).
3. **The framework** is the script's command when the script is one command (no `&&`, `;`, `|`, `concurrently`,
   `run-p`, `turbo`), and the command runs as `<pm> <in package> exec <command> <its own args> <port args>`,
   any port or host args of its own dropped. The forms below each start in the package's folder (run on pnpm
   12, npm 11 and bun 1.3; yarn is the documented yarn 1 `--cwd`, not run): pnpm `pnpm --dir <package> exec
<command>`; npm `cd <package> && npm exec -- <command>` (`npm --prefix` leaves `exec` in the root); yarn
   `yarn --cwd <package> exec <command>`; bun `bun run --cwd <package> <command>`. A chained script runs as
   `pnpm --dir <package> run <script>`, `npm --prefix <package> run <script>`, `yarn --cwd <package> run
   <script>` or `bun run --cwd <package> <script>`:
   
   | The script runs | Port args 10db adds |
   |---|---|
   | `vite`, `vite dev`, `vite serve`, `react-router dev`, `remix vite:dev` | `--port $PORT --strictPort --host 127.0.0.1` |
   | `next dev` | `-p $PORT -H 127.0.0.1` |
   | `astro dev`, `nuxt dev`, `nuxi dev` | `--port $PORT --host 127.0.0.1` |
   | `webpack serve`, `webpack-dev-server` | `--port $PORT --host 127.0.0.1` |
   | `react-scripts start` | none; `PORT` is set and `HOST=127.0.0.1` goes in front of the command |
   | anything else | none; `PORT` is set |
   
   A chained script runs as `<pm> --dir <package> run <script>` with `PORT` set.

4. **What it found, for each repository**, read on 2026-11-29 (paths from each repo root):
   - 10db: `apps/desktop/package.json` `"dev:preview": "vite --no-cors"`, the port pinned in
     `apps/desktop/vite.config.ts:48` (`port: 1420, strictPort: true`); the CLI's `--port` overrides it, as
     `apps/desktop/e2e/playwright.config.ts:77` already does. Result:
     `pnpm --dir apps/desktop exec vite --no-cors --port $PORT --strictPort --host 127.0.0.1`.
   - orgtools: `orgtools/frontend/package.json` `"dev": "next dev"` (Next 16), no port in config. Result:
     `pnpm --dir orgtools/frontend exec next dev -p $PORT -H 127.0.0.1`. Its marketing pages render alone; its
     `/app` pages call `/api`, which only its nginx at port 80 proxies, so they are §5.3's case.
   - Ampsio: `amps/frontend/package.json` `"dev": "next dev"`, but its server layout gates on a session from the
     backend and the browser reaches `/api` through the stack's proxy (`amps/proxy/nginx.conf`): §5.3.

A project whose served app comes up but whose pages need a stack shows it in the health check: the first page
route answers 500, or every page lands on its sign-in after the dev login. Either sends the pass to §5.3 once.

### 5.3 A stack project: the copy setup

**When.** Before the pass's first `ready`, when a stack is seen (§5.1) and the project has no `copyAppCommand`.
A saved `copyAppCommand` that fails at a later pass's open sends that pass here too, starting from the failure's
output ("from the failure"). Never once a pass is `ready` (§3).

**What runs.** One session, a lane of a setup task 10db makes (`copy_setup`, one area, never on the Board), in the
pass's copy, on the project's account, before any page lane runs there. Its brief names what to read (compose
files, the Makefile, the dev, migrate and seed scripts, `AGENTS.md`, `.env.example`), that the commands it saves
must work from a freshly cut copy and make whatever they need themselves (a file it writes by hand is gone
before they run), the project's own `copyTeardownCommand` when the builder set one (to use, not replace), and the
order to try. Its environment carries `PORT` and `TENDB_APP_URL` (the pass's picked port, set last as §5.1 sets
them) and `TENDB_COPY_ID`, so a saved command names `$PORT`, never a number:

1. the web package in the copy against the builder's running stack, pointed at it by its own env names, when the
   frontend reads its backend from env (no data is made);
2. a database of the copy's own on the builder's running database server, when the repository has copy-aware
   targets (`TENDB_COPY_ID` in its Makefile or scripts, as Ampsio has);
3. a stack of the copy's own, only under its own compose project name (`-p <name>-$TENDB_COPY_ID`), with no
   fixed host port, no `container_name` and no volume shared with the builder's stack.

**Every try is the lane's own Bash call**, so it is judged by the judge the lane already runs under on its
account: Claude Code's auto mode on a Claude plan, Bedrock or an API key; Codex's Auto-review on a ChatGPT plan;
10db's permission broker and guard on both
(`decisions/2026-11-25-the-judge-takes-a-copys-project-commands-as-the-copys-own.md` applies: the copy's project
commands are the copy's own). The session's sandbox is a copy lane's, with the project's Allow localhost (on by then:
the setup waits at the ask of §7.1 like the app), Docker by the project's switch. 10db runs no command string the model hands it that the lane did
not run itself under that judge.

**Its tools** (MCP, offered only to that lane):

- `save_copy_setup({ appCommand, teardownCommand, copyDevLoginCommand? })`: refused unless each command's exact text
  is a Bash call of this session that the judge allowed and that exited 0, the app command's run after the
  teardown's latest run. It ends the session and hands the commands to 10db's check below; nothing is saved yet.
- `cannot_set_up_copy({ tried: string[], why: string })`: plain sentences, masked as prose (`maskedProse`), that
  become `copy_tried` and `copy_problem`. A line that reads as a command (a backtick span, or a line whose first
  word is a program the session ran) is replaced by "10db tried a command of its own" before it is stored.

**After the session,** saved or not, 10db first runs the last teardown command the session ran with exit 0 (the
handed one, if any), then restores the copy to its start: tracked files reset, and every untracked file removed,
ignored ones included, except the seeded directories; nothing else has run in the copy yet (put-back is after,
§4.1). So nothing the setup wrote lands in the pass, and the copy is what every later pass's copy will be.

**10db's check** of handed commands then runs the app command once itself in that fresh copy (started shape,
§5.1 item 1) and probes it as §5.1 does. Healthy: it saves `copyAppCommand` through `patchProject`,
`copyTeardownCommand` only when the builder set none, and `copyDevLoginCommand` only when the project has a dev
login and a browser signed in with the handed one at the copy's own app (the project's own dev login, or the saved
copy one, is signed in with there when none is handed). A copy dev login runs only in copies, where the session ran
it; the project's dev login is never changed, so Board pictures and the builder's folder never run a command the
session wrote. An Activity line names what was saved; the pass goes on to `ready`. Not healthy: its teardown runs, nothing is
saved, and the copy is `failed` (`setup`) with that run's words; only Try Again starts the setup again, so the
setup never loops in one pass. Without a hand-over, the last teardown that exited 0 is pinned as the pass's
teardown when none is pinned, so Discard drops anything its tries left outside the copy.

**Budget:** 20 minutes or 8 app tries. Out of budget, or `cannot`, the pass's copy is `failed` with the agent's
words. Try Again runs the setup again from the last failure; 409 while one runs.

**Provider parity:** the setup is a lane, so it runs on a Claude plan, Claude through Bedrock or an API key, and a
ChatGPT/Codex plan alike, with the same tools (a Codex lane is offered 10db's MCP tools as any lane is), each
under its own provider's judge. Nothing else in this spec runs a model (§12a).

### 5.4 Running, restarting, stopping

The preview module (`apps/daemon/src/preview/`) runs one copy app per live pass instead of one preview per
project: its key is the pass, its folder the copy, its address `passes.app_url`. Its built rules stand: the
ledger, 3 restarts in 10 minutes, the header notice. Its words lose the command: "The preview stopped" with the
output's last lines behind Show More and **Restart Preview**; "The preview runs, but nothing answers yet". A
copy app is stopped at `retiring` (§6.5), when the pass's copy is retried, and at shutdown. A started-shape
app that won't come back after the budget is the same notice; the copy stays `ready`. After a lane's
`install_dependencies` in the copy, a served app is restarted.

A started-shape app outlives its command, in the sandbox the command ran in, and its process group is in the
ledger: it is stopped at shutdown like any copy app, and a daemon that died leaves it for the next start to end. At
start 10db runs the command again (it must be safe to repeat) and reads the address.

### 5.5 Pictures, sign-in, the Preview window, Open in Browser

- `resolveSite` gives every picture of a pass page, its before included, the pass's copy site
  (`{ appUrl: pass.app_url, copy }`). A before shows the page as the copy was cut, before the page's first turn,
  which is where the pass starts. A page whose pass copy is not `ready` takes no picture.
- The dev login runs in the copy with `TENDB_COPY_ID` and `TENDB_APP_URL`, its storage state
  `browser/<project>/copy-<copy id>.json`, as a local copy's does now.
- `PassViewDto.appUrl` carries the copy's address. Open in Browser, Copy Link, Mark Up Page (the Preview
  window's origin check, `decisions/2026-11-25-a-preview-window-reaches-10db-only-through-five-checked-commands.md`)
  and `POST /projects/:projectId/preview/sign-in` use it; with no pass, they use the project's app address as now.
- **10db's own UI in a copy.** The read-only dev UI token is admitted from the copy's origin of the project whose
  app address has the dev UI origin (`TENDB_DEV_UI_ORIGIN`), while that pass is live: the daemon's CORS, Open
  Page's hand-off and the pictures browser's daemon reach (`decisions/2026-11-12-the-pictures-browser-reads-the-daemon-for-10dbs-own-ui.md`)
  take that origin too. No other origin gains anything.

## 6. Pages, closing, discarding

### 6.1 Every pass git call names the copy

Refs and objects are shared by a repository's worktrees, the working tree, index and HEAD are not. So every call
in `apps/daemon/src/pass/` and `delivery/pass-*.ts` that reads or writes files, the index or HEAD runs at the
pass's checkout (`passCheckout(db, pass)`, the batch's worktree): `keepTurnWork`, `keepNamedPaths`, hand edits,
take-out's put-back, `landPaths`, `landSharedChanges`, the review commit's fold, the unowned files at close, and
the turn files. Calls on refs alone may stay on the main checkout; the card names each call it moves.
Every call that moves `refs/heads/<pass branch>` runs in the copy under the copy's repo lock (locks are per
checkout path), so the copy's index follows the branch and a commit in the copy is excluded.
`PassFolderOffBranchError` and the folder card read the copy: "The pass's copy is on another branch". Only the
builder can move it (Open in Editor's terminal); the card offers Switch Back, the built switch.

### 6.2 The watcher

The watcher watches the copy for a pass (`checkoutOf`), so the builder's hand edits in the copy fold into the
owning page (W10) and a write no page owns is carded by the pass-writes rule (`watcher/pass-writes.ts`). Writes
in Your folder are no longer the pass's business. `accountedAt`'s dirt half goes; its shared-chain half stays.

### 6.3 Close on a pull request project

Steps 2 (land), 3 (the scratch gate on the tip,
`decisions/2026-11-10-a-pass-gates-what-its-pull-request-holds.md`), 4 (take-outs) and 6 (push, ready) are
unchanged except that the steps that touch files run in the copy. `passGateKind`'s `FolderAtClose`
(`apps/daemon/src/delivery/pass-pr.ts:116-122`) becomes the gate in the copy of §6.4. Step 7 does nothing: Your folder was never on
the pass's branch, so nothing is fast-forwarded. The pass is `CLOSED`, then `SETTLED` when its pull request
merges. The Move card (`Move <branch> to origin/<base>`) and the realign go: nothing in Your folder needs moving.
Stacking stands (§4.1).

### 6.4 Close on a project where nothing can merge (local delivery, no GitHub remote)

Merge to `<base>` lands the pass the way a local copy lands
(`2026-11-24-10db-local-copy-landing-design.md` §5 steps 2-5), with its loop inside one close step, since a close
step is never recorded below the last (`setCloseStep`, `packages/db/src/store/passes.ts:586-596`).

- **Step 3, the base in** (the step a pull request project uses for its scratch gate): T = `refs/heads/<base>`.
  If the pass tip doesn't contain T, T is merged into the pass branch in the copy (`Git.mergeIntoBranch`,
  generated files resolved as a base update does). This comes before the take-outs, so every page is still in
  the pass. A conflict aborts the merge in the copy (the daemon's own git), reopens the pass (`OPEN`, no close
  step, as a failed close gate reopens it) and leaves a red header notice naming the files, offered with Ask
  Agent to Fix to the page that owns most of them; a signed-off page takes the message as a reopened run
  (`pass/reopen.ts`), so a page with no lane can still fix it.
- **Step 5, the gate,** in the copy after the take-outs, bound to C (the tip) as a local copy's landing gate is:
  the copy is clean at C before and after, else the gate counts for nothing and runs in a scratch worktree of C.
  It carries the pass's copy id, so Ampsio's copy-aware gate tests against the copy's databases.
- **Step 7, the landing,** a loop whose state is on the pass (`land_step`: `merging`, `gating`, `promoting`;
  `land_base` T, `land_candidate` C, `land_attempt`, `land_wait`, `land_wait_detail`, `land_retry_at`), each
  written before it acts, as the copy landing's journal is. `promoting` runs
  `Git.promoteFastForward({ repo: <Your folder>, branch: <base>, expected: T, candidate: C })`:
  - `promoted`: step 7 is recorded, then step 8.
  - A gate that fails in `gating` reopens the pass as step 5's failure does, and a reopen clears the `land_*`
    fields.
  - `base_moved`: `land_attempt + 1`, T read again, then `merging` (T into the pass branch in the copy; a
    conflict is step 3's reopen) and `gating` (the gate on the new C), all inside step 7. On the fourth race,
    `land_wait: base_moving` with one header notice; it retries once the base has been still for 10 minutes.
  - `off_base`, `in_the_way` (with Save and Clear,
    `decisions/2026-11-28-a-landing-that-waits-on-files-says-who-wrote-them-and-can-save-and-clear-them.md`) and
    `index_locked`: a wait, one header notice each with Continue Close, rechecked when the folder watcher sees
    HEAD, the base or a named path change, and every minute.
  - `filters` and `unclear`: the close stops with a notice; `unclear` reads the folder with `Git.classifyFolder`
    first (that spec §8).

  The notice names the files or the branch, never a command.

- **Waits hold no queue.** Step 7 runs in the project's ship queue (`jobKey(batch, JobQueue.Ship)`), with local
  copies' landings, since both promote into Your folder; a wait ends the job and its recheck queues it again.
- **Abandon** is refused only while `land_step` is `promoting`, as a local copy's is; in a wait, Discard ends the
  landing and Your folder is as it was.
- **A lockfile or migration in the pass** lands too (§9 lets pass lanes change them): a landing whose T..C
  touches the `migrations` hazard raises the copy landing's migrations card, and one that touches `deps` raises
  the built install notice for Your folder's lockfile; neither stops the landing.

D8's fast-forward (`pass/fast-forward.ts`) and its `pass-branch-moved` notice, whose words hold a merge command,
go.

### 6.5 Retiring the copy

When the pass is `CLOSED` or `ABANDONED`: `copy_state: retiring`; the copy app stops (served: its group;
started: the pinned teardown); then `retireWorktree` (leftovers saved, as for any batch); then `gone`. The
teardown command and its commit are pinned on the pass at the open's write (§4.1), or by the setup (§5.3) (`passes.teardown_command`,
`teardown_sha`, the ref `refs/10db/copies/<batch>/teardown`), and run in a scratch worktree of that commit, as
`retireCopy` runs a local copy's (`copy-retire.ts:52-67`). A failed teardown keeps the worktree and raises the
built teardown card with Retry. The pass branch stays: it holds the committed pages and the pull request.

### 6.6 Discard (Abandon)

The built steps stand (unsigned pages' work deleted, shared changes dropped, committed pages stay on the
branch), run in the copy, then §6.5. The folder half goes: no put-back into Your folder, no Move to the return
branch, no `pass-abandon` card for a folder off the branch. `PassAbandonedDto.folder` goes.

## 7. Hard limits and the sandbox

- **The copy app run** is the gate runner's, unslotted, under the gate sandbox, its checkout the copy, as the
  preview runs now. Its loopback is the project's Allow localhost (`sandboxLoopback`) and nothing else: no run
  gets an implicit grant. Docker follows the project's switch, for the app, the setup and the teardown.

### 7.1 Asking for Allow localhost in place

Serving needs loopback, so before the app step or the setup (§4.1 step 4) a pass whose project has Allow
localhost off stops at `needs_localhost`. Nothing is turned on by 10db.

- **Started by the builder at the start page:** the progress card shows one plain line, "<Project>'s app needs Allow
  Localhost to show its pages.", with the primary **Allow Localhost** and **Cancel**. Allow Localhost sends the existing `PATCH /projects/:id` with
  `sandboxLoopback: true`, then `POST /passes/:passId/copy/retry`, and the start goes on from the step it waited
  at. Cancel is Discard. The builder never goes to Settings and types nothing.
- **Unattended** (a pass the builder did not start at the start page: a follow-on pass a merged pull request
  opens, `merged-open.ts`): the pass waits at `needs_localhost` and one Inbox item per project (fold key
  `pass-localhost:<project>`) says the same line, with the same one-click Allow Localhost, whose
  answer the daemon applies through `patchProject` and then continues the waiting pass. Discard closes the item.
- The ask names what the switch opens: lanes and the app of every pass of the project may then connect to local
  services. A project with the switch on is never asked.
- The preview hold for pictures outside a pass keeps its built refusal with the switch off (`preview.ts:386-393`),
  now worded without a command.
- **Env files.** The copy has no git-ignored file but the seeded directories, so no `.env*` the builder made in
  Your folder reaches it, and 10db never copies one (reading secrets is a hard limit). The copy app run opens the
  copy's `.env*` files that are _tracked at the start commit_ and count as secret names (`checkoutSecrets`), and
  no others, for reading (`dotEnvReadable`). That amends two built rules: `dotEnvReadable` is no longer only a
  live eval's, and its refusal without Docker (`apps/daemon/src/sandbox/gate-sandbox.ts:378-382`) is lifted for
  the copy app run, whose own process (a Next or Vite server) reads the file, not a container. The reason: a file
  the builder committed and pushed is outside the Mac's secrets already (it is on `origin`). Untracked ones stay
  closed, and lanes keep their rule
  (`decisions/2026-11-24-a-checkouts-env-file-answers-a-stat-but-not-a-read.md` stands for them).
- **`PORT`, `TENDB_APP_URL` and `TENDB_COPY_ID`** are set last by 10db; the project's env can't supply them.
- **The setup's commands** are the lane's own Bash calls, judged by its provider's judge (§5.3), so a command
  that would destroy data (a second database on the builder's data volume) or reach out is refused by the judge,
  not a rule list. A saved command later runs unjudged, as every Copy App Command the builder types does; it is
  the same text the judge allowed, and a builder's own teardown is never replaced.
- **Open in Editor** runs the builder's editor outside the sandbox on the copy's folder, which holds code agents
  wrote, as Your folder did. The builder is trusted (`decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md`).
- **The dev UI token** gains one origin (§5.5); it stays read-only.
- A pass lane's sandbox is a worktree lane's: the copy is its checkout, and a read under the worktrees folder
  outside its own copy is carded (`sandbox/AGENTS.md`, `outside-copy`).

## 8. What the builder sees

- **Start Pass** sends the open and the start page shows the pass's progress card in place of the lists: one line
  per state of §3 ("Making the pass's copy…", "Setting up copies for Ampsio…",
  "Starting Ampsio's app…"), each with its elapsed time once past two seconds, and Discard. At `ready` the
  workspace opens.
- **Failed:** "10db couldn't start Ampsio's app in a copy." then what it tried, one line each ("Ran the
  frontend alone: the pages need the backend", "Started a database for the copy: the app never answered"),
  Show More for the output's last lines, **Try Again** and **Discard**. Never a command.
- **The start page loses** the folder's lines: changed files per page, the "commits ahead of the base" ask,
  Stop the Turn and Open, Open When It Ends, and the closed pass's Move line. Docker off and no changed-files
  check stay; no app address shows only when §5.1 found no app.
- **The pass header's ⋯** gains **Open in Editor** (designed; today `takeover/opener.ts` opens Terminal and
  iTerm only). It opens the copy's folder in the editor chosen in a new setting, Settings › Sessions › Open
  Folders In: by default the app macOS opens source files with (Launch Services' default for
  `public.source-code`) when it is one of Cursor, Visual Studio Code, Zed, Windsurf, Sublime Text, Nova or BBEdit,
  else the first of those installed, else Finder. `POST /passes/:passId/open-in-editor` opens it with `open -a`
  (`takeover/opener.ts`'s shape); a failure says which app and where to choose another.
- **Board tasks** never say "Waits for the UI Workbench pass to close" again.

## 9. What goes

- W9: `passHoldsFolder`, `passHoldingFolder`, the placement proposal and refusal for a pass, the scheduler's
  `PASS_FOLDER_WAIT_*` notices, `FolderHolderKind.PassOpen` and `PassClosed` and their exclusion rows.
- The dirt: `pass_dirt`, `PassDirtEntry`, `PassOpenedDto.dirt`, the dirt ref, `Git.openPassBranch`,
  `Git.undoPassBranch`, `delivery/pass-recover.ts`'s dirt-ref recovery, the watcher's dirt accounting.
- Opening's folder checks and `whenBusy` (§4), `PassOpenedDto.aheadOfBase`, the Start Pass lacks
  `ahead_of_base`, `lanes_in_folder`, `unfinished_batch`, `operation_in_progress`, `detached_head`,
  `return_branch`.
- D8 (`pass/fast-forward.ts`), the settle's realign and Move card (`delivery/pass-settle.ts`), the gate in Your
  folder.
- `move-copy.ts`'s hazard trigger: a pass lane's `request_claim` for `migrations` or `deps` is granted as in any
  copy. The preview-broken trigger stays.
- The preview's run in Your folder for a pass; its Allow localhost refusal for a pass becomes the ask in place
  (§7.1). The hold for pictures outside a pass stays (§5.1).

Kept: `returnBranch` and `startSha` (written as §4.1 says), kept work, shared holds and the chain, sign-off,
take-out, the pull request, review links, the pass of one.

## 10. Recovery

| The daemon dies                              | On restart                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| after the open's write, before the cut ends  | the pass's batch is `CUTTING`: the pass's own recovery (`resumePassWork`) cuts it again from scratch, as a refused cut's undo then a cut; the batch recovery still leaves pass batches alone                                                                                                                                                             |
| while `setting_up`                           | the setup lane is not resumed: the copy is restored to its start (§5.3) and the setup starts again from the last failure; no put-back has run yet, since start-up's put-back (`pass/resume.ts`) runs only for a `ready` copy                                                                                                                             |
| while `putting_back`                         | only the put-back runs again (it is safe to repeat), then `ready`; the app step, the setup and the restore are not re-entered                                                                                                                                                                                                                            |
| while `starting` or `ready` (served)         | the ledger reaps the old server; the app starts again on `app_port` when free, else a new port, and `app_url` changes (`pass.changed`; pictures in flight are aborted as for a changed address)                                                                                                                                                          |
| while `starting` or `ready` (started)        | its command runs again and its printed address is read                                                                                                                                                                                                                                                                                                   |
| while `failed`                               | nothing runs; the start page shows the failure; Try Again is the builder's                                                                                                                                                                                                                                                                               |
| during close step 3's merge or step 5's gate | the step runs again from the copy's head; a merge half made is aborted first (`git merge --abort` in the copy, the daemon's own)                                                                                                                                                                                                                         |
| during close step 7                          | at `promoting`, `Git.classifyFolder` reads Your folder with the pass's `land_base` and `land_candidate` first and acts on its row (the copy landing spec §8), so a move cut short between `read-tree` and `update-ref` is never read as the builder's edits; at `merging` or `gating`, that sub-step runs again from the copy's head; a wait waits again |
| while `retiring`                             | the teardown and `retireWorktree` run again; both are safe to repeat                                                                                                                                                                                                                                                                                     |
| with a worktree on disk for a `gone` copy    | the worktree sweep removes it, as for any finished batch                                                                                                                                                                                                                                                                                                 |

## 11. State table

Design, not a test list. Rows the plan's cards cite by letter. "Before ready" means the copy has never been
`ready`.

|     | Pass               | Copy                                     | Event                                                                                           | Next                                                                                                                                  |
| --- | ------------------ | ---------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A   | OPEN               | making                                   | cut and install pass                                                                            | starting; or setting_up when the compose rule sees a stack and there is no copy app command; or put-back and ready with no app        |
| B   | OPEN               | making                                   | cut or install fails                                                                            | failed (`cut` / `install`)                                                                                                            |
| C   | OPEN               | starting                                 | healthy (§5.1)                                                                                  | put-back; ready                                                                                                                       |
| D   | OPEN               | starting                                 | not healthy, a stack seen, no copy app command                                                  | setting_up                                                                                                                            |
| E   | OPEN               | setting_up                               | `save_copy_setup`; copy restored; 10db's run of the handed command in the fresh copy is healthy | settings saved; put-back; ready                                                                                                       |
| F   | OPEN               | setting_up                               | `cannot`, budget spent, or 10db's run of the handed command not healthy                         | copy restored, nothing saved, failed (`setup`); only Try Again re-enters                                                              |
| G   | OPEN               | starting                                 | no stack seen; no answer in 3 minutes or the process exits                                      | failed (`app`)                                                                                                                        |
| H   | OPEN               | failed                                   | Try Again                                                                                       | the failed step's state (409 while a setup runs)                                                                                      |
| H2  | OPEN               | making, before the app step or the setup | the app or the setup would run and Allow localhost is off                                       | needs_localhost; the start page's ask, or for unattended work one Inbox item                                                          |
| H3  | OPEN               | needs_localhost                          | Allow Localhost (the start page or the Inbox item)                            | `sandboxLoopback` patched on; the step it waited at runs                                                                              |
| H4  | OPEN               | needs_localhost                          | Cancel                                                                                          | Discard (row K)                                                                                                                       |
| I   | OPEN               | ready                                    | the app exits or stops answering                                                                | restarts within the budget, else the header's "The preview stopped" with Restart Preview; stays ready; pages, Close and Discard go on |
| J   | OPEN               | starting, at a later pass's open         | the saved copy app command fails                                                                | setting_up, from that failure                                                                                                         |
| K   | OPEN, before ready | making, starting, setting_up or failed   | Discard                                                                                         | the job or the setup lane stops; ABANDONED; copy retiring (the pinned teardown) → gone                                                |
| L   | OPEN, after ready  | ready                                    | Discard                                                                                         | ABANDONING, then ABANDONED; copy retiring → gone                                                                                      |
| M   | CLOSING (PR)       | ready                                    | step 8                                                                                          | CLOSED; copy retiring → gone                                                                                                          |
| N   | CLOSING (local)    | ready                                    | step 3's or step 7's merge conflicts                                                            | OPEN, red notice, Ask Agent to Fix                                                                                                    |
| O   | CLOSING (local)    | ready                                    | step 7 `off_base` / `in_the_way` / `index_locked` / `base_moving`                               | CLOSING, waits, one notice; Discard ends the landing                                                                                  |
| P   | CLOSING (local)    | ready                                    | step 7 `promoted`                                                                               | SETTLED; copy retiring → gone                                                                                                         |
| Q   | CLOSED             | gone                                     | pull request merges                                                                             | SETTLED                                                                                                                               |
| R   | OPEN               | ready                                    | pull request merges while open                                                                  | close and carry-over as built; the follow-on pass gets its own copy                                                                   |
| S   | any                | retiring                                 | teardown fails                                                                                  | stays retiring, teardown card, Retry                                                                                                  |

| T | OPEN, before ready | any but ready | a message to a page (a first message included) | kept on the thread; the page's lane launches only once the copy is `ready` (the scheduler's launch facts hold it) |
| U | OPEN, before ready | any but ready | Close Pass | refused (409): nothing to close; Discard is offered |

A pass that never reached `ready` has no commit, so no pull request: R can't happen before ready.

## 12. Testing

Per `.claude/rules/testing.md`: core here is worktrees, recovery, git landings and the sandbox; each test is on the
real-git-repo rung or the real pipeline. The pure serve-command table gets one table test. One e2e extension
of `apps/desktop/e2e/workbench.spec.ts`: a fixture repository whose dev script serves on `PORT` opens a pass
through the progress card, Open in Browser opens the copy's port, Open in Editor answers, and a broken dev script
shows the failure and Try Again, and a project with Allow localhost off shows the ask and starts after Allow Localhost.
The e2e runs fake sessions with an unsandboxed gate, so the env-file grant of §7 and the absence of any loopback
grant get their own case on the Seatbelt rung (`test/gate-sandbox.seatbelt.test.ts`, the macOS
job). The plan's cards name each test and its value card. Existing
tests that assert the folder behaviour this spec removes are deleted, not ported.

## 12a. Provider parity

Everything here but the setup (§5.3) is 10db's own work, with no model: the cut, the app, pictures, the close
and Open in Editor behave the same on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex
plan. The setup is a lane on the project's account under that provider's own judge, with the same tools. Page
lanes keep their built provider rules
(`decisions/2026-11-11-a-pass-runs-on-the-projects-account-claude-or-codex.md`).

## 13. Open questions

None for the builder. The editor default (§8) is a call made here, logged in its decision with what it costs if
wrong.
