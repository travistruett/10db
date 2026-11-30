# Task 8: the copy setup session for stack projects

Read the index's Brief and Global Constraints first. Size: Core (permissions, the sandbox, a model run). Track B,
after task 7; beside task 9. About 550 lines.

**Files.**

- New `apps/daemon/src/copy-setup/`: `copy-setup.ts` (`CopySetup`), `brief.ts` (the session's brief, from spec
  §5.3), `tools.ts` (the two MCP tools' handlers), `index.ts`, `AGENTS.md`.
- `apps/daemon/src/mcp/`: register the tools, offered only to the setup task's lane, as `save_dev_login` is
  offered only to the sign-in setup task's lane (`mcp/sign-in-setup-tool.ts`).
- `packages/db`: the setup task kind or marker, never on the Board (follow `signInSetupTask`'s shape).
- `apps/daemon/src/delivery/pass-copy.ts`: rows D, E, F, J call `CopySetup.run`.
- `apps/daemon/src/daemon/start.ts` wiring.

**Implements:** `CopySetupStart`, `CopySetupOutcome`, `CopySetup`, `save_copy_setup` and `cannot_set_up_copy`
over `SaveCopySetupInput` and `CannotSetUpCopyInput`; Claude's Bash `exitCode` in
`apps/daemon/src/sessions/claude-tool-calls.ts` (index Interfaces). First check against the pinned Claude Code what
a failed Bash call's tool result carries (`is_error`, an "Exit code <n>" line) and write it in `sessions/AGENTS.md`.
**Calls:** the session's recorded Bash calls and their outcomes, read from its events as `ToolCallView`
`kind: 'command'` (`packages/contracts/src/tool-call-view.ts:79-88`), never the model's word,
`runCopyApp` with `appPort` and `serves` (task 7), `checkDevLogin` (`pictures/sign-in-check.ts`), `maskedProse`,
`patchProject`, `patchPassCopy`, `Git.changedPaths` and the daemon's own reset in the copy.

**State-table rows:** D, E, F, J.

**What to build** (spec §5.3):

- **When** (rows D, J): `preparePassCopy` gets `{ up: false, stack: true }` before the copy's first `ready`, or a
  saved copy app command fails at a pass's open. It writes `setting_up` and runs one session: a lane of the setup
  task in the pass's copy, on the project's account (Claude Code or Codex), before any page lane, its brief spec
  §5.3's with the picked port, the project's own teardown when set, and the failure's `problem` and `tail`.
- **Its sandbox** is a copy lane's with loopback on for this session (`LaneSessionInput`'s loopback, set by the
  setup task, not the project's switch) and Docker by the project's switch. Its command env carries `PORT` and
  `TENDB_APP_URL` for the pass's picked port (`withAppEnv`, task 7) beside `TENDB_COPY_ID`, so saved commands name
  `$PORT`. The brief says saved commands must work from a freshly cut copy. Its tries are its own Bash calls under
  its provider's judge; 10db adds no tool that runs a command string.
- **`save_copy_setup`** (row E): refused unless each command's exact text was a Bash call of this session that
  ran (allowed) and exited 0, the app command's after the teardown's latest. It ends the session and hands the
  commands on; nothing is saved yet.
- **`cannot_set_up_copy`** (row F) and a spent budget (20 minutes, or the 9th app try counted from the session's
  calls that ran the app command shape): `failed` with `failedStep: setup`; `problem` and `tried` through
  `maskedProse`, with any line holding a backtick span or starting with a program the session ran replaced by
  "10db tried a command of its own".
- **After the session**, saved or not: run the last teardown that exited 0 (the handed one, if any), then restore
  the copy to the start commit (reset tracked files; remove every untracked file, ignored ones included, except the
  seeded directories). Then **10db's check**: run the handed app command once in that fresh copy (started shape)
  and check health. Healthy: save `copyAppCommand`, `copyTeardownCommand` only when the project has none, and
  `devLoginCommand` only when it also signs in at the project's own address with no copy id; one Activity line
  names what was saved. Not healthy: its teardown runs, nothing is saved, row F with that run's words; only Try
  Again re-enters. Without a hand-over, pin the last teardown that exited 0 as the pass's teardown when none is
  pinned.
- **Stopping:** Discard or shutdown stops the session; a restart doesn't resume it: the copy is restored and the
  setup starts again from the last failure. Try Again while a setup runs answers 409.

**Tests.**

1. `copy-setup/tools.test.ts` (real SQLite, the session's recorded calls written as rows, a fake gate runner at
   the child-process boundary), with a Claude row and a Codex row of the recorded calls: `save_copy_setup` with a command the session never ran is refused and saves
   nothing; one it ran and that exited 0 is saved only after the copy's reset and 10db's own healthy run, and an unhealthy run saves nothing; a builder's teardown is kept.
   `Value: protects=only commands the lane's judge allowed reach the project's settings; fails_when=save takes a
   command the session didn't run, or replaces the builder's teardown; why_new=permissions; no_claim=the model
   finds a working setup`.

2. `copy-setup/restore.test.ts` (a real git repository with a worktree): the restore after a session removes
   the setup's tracked edit and untracked and ignored files in the copy, keeps the seeded `node_modules`, and
   leaves Your folder byte-identical. `Value: protects=the setup's reset touches only the pass's copy;
   fails_when=the restore names Your folder or removes seeded packages; why_new=data loss; no_claim=teardown
   commands`.

If the setup task needs a schema change (its marker), generate a provisional forward migration (Global
Constraints).

**Spec:** §5.3, §7 (judged commands), §12a.

**Done when** the test is green after red, and in the dev window a project with a compose-backed frontend reaches
`setting_up` and either saves a setup or fails with plain words.
