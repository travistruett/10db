# apps/daemon/src/permissions

- `isReadTool` (Read, Grep, Glob, LS) is the one list of read tools: the broker and the Inbox's delegation read it.
  `SECRET_READ_KEY` marks a read tool's card for the checkout's secret or a folder that holds it, which only the
  builder answers. Nothing allowed on a folder above the secret opens it: the broker keeps such an ask on a card of its own
  (`secretReadCardFoldKey`, which no folder's card joins or closes) and lets only a rule at or under the secret answer it.
- `expected-write.ts` builds a replace_all edit's result only up to `EXPECTED_WRITE_MAX_CHARS`; past it the call
  gets no allowed-write hash, so its card excuses no write.
- `permissions/network-hosts.ts` is the builder's way to allow a project's hosts ahead of a card: the same project-wide `SandboxNetworkAccess` rules, checked through `storableRule`, and refusing loopback and over-broad patterns (`decisions/2026-10-29-project-network-hosts.md`). `allowHostsForBuilder` is an Allow and Set Up Again click (source null, a removal's tombstone cleared); `keepSetupHosts` is Commit's keep (source `setup`, skipping a tombstoned host); `removedNetworkHosts` reads the tombstones (`network-hosts-removed:<projectId>`) that a setup run's rounds respect (`decisions/2026-12-10-a-setup-run-allows-public-downloads-for-itself.md`).
- A project's hooks run only once approved by hash (`hook-approvals.ts`, app settings). Their card
  (`inbox/hook-approval.ts`) is one per project (fold key `project-hooks:<projectId>`, `refresh: true`), so a later
  session rewrites it with the hooks waiting then. Allow All approves every runnable hook in its detail, Allow Selected
  only the answer's `picks` that the detail holds, Not Now nothing. No session waits on the card; repo text reaches it
  through `inbox/repo-text.ts`. Settings › Trust lists a project's approvals on `ProjectTrustDto.approvedHooks`, and
  `DELETE /projects/:projectId/hook-approvals/:hash` (`revokeHook`) takes one back; it is not builder-only, as it
  only narrows what sessions run.
- `rules.ts`'s `WRITE_TOOLS` holds Claude Code's tool names; a Codex edit reaches the broker as one `Edit` per hunk. A new harness maps its edits to these names or adds its own.
