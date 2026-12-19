# A project can read linked issues directly from Linear

- **Date:** 2026-12-16
- **Amended by:** `decisions/2026-12-19-a-projects-linear-key-is-its-whole-linear-connection.md`, the key now also carries matching, checks and updates
- **Amends:** [Linear needs no link](2026-11-22-linear-needs-no-link.md) for build context and the project’s issue check

## Decision

The builder can give a project a Linear personal key with Read permission or select a saved connection.
10db keeps the key in the Mac’s Keychain. It checks the workspace and viewer before using that key.
The daemon reads the team workflows visible to it and looks up the project’s linked issues by stable id.
The builder can compare the recorded keys with the current keys and states. A missing issue may be
outside the key’s reach. A check never changes a task or a Linear issue.

With a connection, every provider gets the same fenced snapshot from the daemon on a fresh build.
Turning off project reporting or the existing MCP trust switch still stops automatic reads.
A failed direct read puts the reason in the brief. The lane can start. Without a connection the
reporter still reads through the account’s Linear sign-in. Matching, import, Auto-start checks,
the daily check and all updates keep their existing paths.

## Why

The agent’s sign-in and the layout of its tool replies can change independently of the project.
Even the field called `id` can be a readable issue key in one reply and a UUID in another.
The GraphQL selection pins the fields the daemon consumes. A workflow state exposes a stable id,
its type and its position alongside the team’s own name. Several stages can share a type, so
discovering the workflow does not authorize a status change. Existing conventions remain optional.
We do not need a mapping for form fields, additional labels or stages just to read an issue.
