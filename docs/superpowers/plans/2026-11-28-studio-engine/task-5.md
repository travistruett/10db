# Task 5: controls that only work on the Mac running 10db say so and offer the host's way

Read the index's Brief and Global Constraints first. Size: Feature. Goal task
`tsk_01a21a42-37ae-7253-82b0-063691aeccb8`. Builds on task 4. No Rust. Tasks 5, 6 and 8 can be one implementer.

**Files:** `apps/desktop/src/desktop/choose-folder.ts`; `views/project-setup/folder-field.tsx`;
`views/sessions/plan/record/export-button.tsx`; the Open in Terminal sites (`views/sessions/session-menu.tsx`,
`chat-tab.tsx`, `terminal-banner.tsx`); `views/workbench/open-page.ts` and the callers of `previewAvailable()`;
`views/settings/remote-access-section.tsx`; the five "This Mac" strings in `apps/desktop/src`;
`apps/daemon/src/takeover/` and its route in `api/app.ts`; `apps/daemon/src/takeover/AGENTS.md`.

**Calls:** `remoteHost()`, `useRemoteHost()`.

**State-table rows:** none.

| Control                               | In a remote window                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Choose Folder (Add Project, Export)   | `canChooseFolder()` is false, so both sites fall to the typed path they already have; the field says "A path on <name>" |
| Open in Terminal                      | only Copy Command, with "Run it in a terminal on <name>"                                               |
| Open Page, Mark Up Page, Preview      | a line in place of the button: "This page runs on <name>. Open it there."                              |
| Settings › Remote Access              | one line: "Remote Access is set on <name> itself", and no switch (turning it off would cut this window off) |
| "This Mac" in app-wide settings       | the host's name: Capacity's "Tasks at Once on <name>", and the like                                    |

- The daemon holds the terminal rule too: a takeover asked by a `device` principal behaves as
  `TerminalApp.Copy` whatever the setting, so no paired device ever opens an app on the host's screen. Read
  `c.var.principal` in the route and pass it down; do not test the listener.
- `PUT /sharing/stay-reachable` (task 10) and `POST /sharing/connect` already refuse a device. `PUT /sharing`
  does not; leave it, the phone's own page relies on nothing there, and say so in `sharing/AGENTS.md`.
- Sign-in pages are task 6. A folder browser for the host, the host's app ports and Copy SSH Command are spec
  slice 5, outside this goal.
- On This Mac every control behaves and reads exactly as today.

**Tests.** No unit or component test. Extend task 3's second window: Add Project shows the typed path and no
Choose Folder, and a path typed there is inspected by the daemon; a chat's menu offers Copy Command only.

**Spec:** "10. Per provider" (what stays on the host); "Builder's cut" rows 4 and 5.
