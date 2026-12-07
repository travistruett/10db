# apps/daemon/src/permissions

- `isReadTool` (Read, Grep, Glob, LS) is the one list of read tools: the broker and the Inbox's delegation read it.
  `SECRET_READ_KEY` marks a read tool's card for the checkout's secret or a folder that holds it, which only the
  builder answers. Nothing allowed on a folder above the secret opens it: the broker keeps such an ask on a card of its own
  (`secretReadCardFoldKey`, which no folder's card joins or closes) and lets only a rule at or under the secret answer it.
- `expected-write.ts` builds a replace_all edit's result only up to `EXPECTED_WRITE_MAX_CHARS`; past it the call
  gets no allowed-write hash, so its card excuses no write.
- `permissions/network-hosts.ts` is the builder's way to allow a project's hosts ahead of a card: the same project-wide `SandboxNetworkAccess` rules, checked through `storableRule`, and refusing loopback and over-broad patterns (`decisions/2026-10-29-project-network-hosts.md`).

- `rules.ts`'s `WRITE_TOOLS` holds Claude Code's tool names; a Codex edit reaches the broker as one `Edit` per hunk. A new harness maps its edits to these names or adds its own.
