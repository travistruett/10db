# A note is written only for what nothing else says, and the two largest app files are capped

- **Date:** 2026-12-13
- **Amends:** 2026-11-13-module-notes-live-beside-the-module.md

## Decision

A note goes in an `AGENTS.md` only for a rule, a reason or a trap that neither the code nor an existing module
doc says. A change those already explain needs none. A change that makes a doc wrong still fixes it.

`apps/daemon/AGENTS.md` and `apps/desktop/AGENTS.md` each stay under 20,000 bytes;
`tests/repo/src/agent-docs.test.ts` checks it. They hold the app's own rules, the rules that cross modules and
an index. Where notes go is unchanged: beside the code, which now includes `apps/daemon/src/api/`,
`apps/daemon/src/slack/` and `apps/desktop/src-tauri/`.

## Why

The two files were split on 2026-11-13 and regrew to 29,415 and 24,198 bytes, because "write a note in the
nearest one" was read as "describe every change", and the app file was the easiest place to do it. Every
session in an app reads its file, and pull requests that each add to it conflict on every merge of `main`.

A byte cap fails in CI when a module's detail goes back into an app file, which a written rule alone did not
stop. The 5,000-word budget every `AGENTS.md` already has is too high to hold these two to an index.
