# Task 5: the note's files in the brief and the skill; Settings' sentence; the decision and docs

Read the index's Brief and Global Constraints first. Size: Feature. After task 4. About 80 lines.

**Files.**

- `apps/daemon/src/briefing/prompts.ts`: `renderHandoff` lists `orientation.files` after "Next action", as
  `Read first:` with one `- <path>: <why>` per file, and nothing when the field is absent or empty. The
  compaction re-injection uses `renderHandoff`, so it gets them too.
- `packages/harness/plugin/skills/handoff/SKILL.md`: the optional seventh part, up to 12 repo-relative paths the next
  session should read first, each with a line on why. It is optional, and the six parts stay as they are.
- `apps/desktop/src/views/settings/project-general-form.tsx`: Fresh Session's description gains a second sentence:
  "At 30% with Firm Reminder at 40%, lanes with a 1M-token memory instead hand off at their next clean commit after 300k,
  and by 400k." No new control.
- A new decision file in `docs/architecture/decisions/`, named `2026-11-30-lanes-on-a-1m-window-hand-off-at-a-checkpoint` (by the decisions
  README's format): it amends `2026-11-25-lanes-hand-off-at-300k-and-stop-at-400k.md` for learning projects on a 1M
  window. It records the control arm 300k/380k/400k, the checkpoints, `keep_context` once, and that slice 3's loop
  may move new tasks to other arms. Amend the older file's header to point at it.
- `AGENTS.md` notes touched by tasks 1-4 are checked for anything they missed; `docs/architecture` research notes
  are not edited.

**Interfaces it calls:** `HandoffOrientation` (task 1).

**State-table rows:** none; spec §3.

**Tests.** None. `renderHandoff` is text. The Settings sentence is checked in the dev window (the
`10db-dev-window` skill), and a screenshot goes in the pull request.

**Spec:** §3, §4.1.

**Done when** typecheck and lint pass, the dev window shows the sentence under Fresh Session, and the pull request
body opens with the index's brief.
