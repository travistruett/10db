# Open in Editor opens a pass's copy in the builder's editor

- **Date:** 2026-11-29

## Decision

Spec: `~/Agents/notes/10db/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §8.

- The pass header's ⋯ has Open in Editor. `POST /passes/:passId/open-in-editor` makes the daemon run
  `/usr/bin/open -a <app> <copy folder>`, as Open in Terminal opens its app (`apps/daemon/src/takeover/opener.ts`).
- The app is Settings › Sessions › Open Folders In. Unset, it is the app Launch Services opens
  `public.source-code` with, when that is Cursor, Visual Studio Code, Zed, Windsurf, Sublime Text, Nova or BBEdit;
  else the first of those installed; else Finder.
- A failure names the app and says to choose another in Settings › Sessions.

## Why

The builder rarely edits by hand, but when the pass is in a copy the copy's folder is the only place to do it,
and its path under `~/.10db/worktrees` is not one to type. The macOS default for source files is the best
signal of the builder's editor a GUI app has; the GUI has no `$EDITOR`. If the default is wrong the cost is one
setting change.
