# The copy setup agent is removed, so the protocol is bumped to 28

- **Date:** 2026-12-25
- **Supersedes:** `decisions/2026-11-29-a-copy-setup-session-works-out-a-stacks-copy-app-and-saves-it.md`
- **Amends:** `decisions/2026-12-02-work-the-builder-watches-takes-a-lane-over-the-machine-cap.md`, whose copy
  setup task no longer exists

## Decision

No session works out a pass copy's commands. A project whose app is not worked out waits on Work It Out
(`delivery/work-it-out-gate.ts`, `onboarding/`). Its two MCP tools (`save_copy_setup`, `cannot_set_up_copy`),
the task it ran as, its lane's own rules and its words in the window are removed, and so is
`PassViewDto.copyWait`, which only its run's queue wait ever filled. `PROTOCOL_VERSION` goes from 27 to 28.

A copy a restart finds at `setting_up` was left by an earlier release. `delivery/drop-copy-setup.ts` pins the
last teardown the session ran that exited 0; ends each open setup task and its lane before anything is awaited,
so a lane the restart queued again never launches; runs the teardown; puts the copy back to its start on the
pass's own branch; and the copy then waits on Work It Out. A stop cuts the teardown, which stays pinned for the
retire. A pass whose Discard was recorded before the restart ends its setup task at the retire.

`tasks.copy_setup_pass_id` and the `setting_up` state stay in the schema. A setup task of the past stays off the
Board, unsized and unmatched.

Work the builder watches still takes a lane over the machine cap and starts on a Mac held for load alone: a
pass's lanes and an onboarding repair.

## Why

Work It Out replaced the agent in release order: nothing called its `run` any more, only its `abandon`. Its
rules in the runner, scheduler and MCP server were a second set to keep right for a session that never
started.

## Cost if wrong

A project Work It Out can't prove has no second way to get its app into a pass's copy: its copy settings are
set by hand. A pass whose restore fails at this step shows it failed, and Try Again waits on Work It Out
without restoring again, as before.
