# apps/daemon/src/permissions

- `isReadTool` (Read, Grep, Glob, LS) is the one list of read tools: the broker and the Inbox's delegation read it.
  `SECRET_READ_KEY` marks a read tool's card for the checkout's secret or a folder that holds it, which only the
  builder answers. Nothing allowed on a folder above the secret opens it: the broker keeps such an ask on a card of its own
  (`secretReadCardFoldKey`, which no folder's card joins or closes) and lets only a rule at or under the secret answer it.
- `expected-write.ts` builds a replace_all edit's result only up to `EXPECTED_WRITE_MAX_CHARS`; past it the call
  gets no allowed-write hash, so its card excuses no write.
- `permissions/network-hosts.ts` is the builder's way to allow a project's hosts ahead of a card: the same project-wide `SandboxNetworkAccess` rules, checked through `storableRule`, and refusing loopback and over-broad patterns (`decisions/2026-10-29-project-network-hosts.md`). `allowHostsForBuilder` is an Allow and Set Up Again click (source null, a removal's tombstone cleared); `keepSetupHosts` is Commit's keep (source `setup`, skipping a tombstoned host); `removedNetworkHosts` reads the tombstones (`network-hosts-removed:<projectId>`) that a setup run's rounds respect (`decisions/2026-12-10-a-setup-run-allows-public-downloads-for-itself.md`).
- A project's hooks run in its sandboxed sessions only once approved by hash (`hook-approvals.ts`, the app setting
  `trust.hook-approvals.<projectId>`). Their card (`inbox/hook-approval.ts`) is one per project (fold key
  `project-hooks:<projectId>`, `refresh: true`), so a later session rewrites it with the hooks it finds then.
  - The card has two forms. With a hook waiting it asks: Allow All approves every runnable hook in its detail, Allow
    Selected only the answer's `picks` that the detail holds, Not Now nothing. A hook on an event 10db's guard owns
    (`TENDB_CLAUDE_HOOK_EVENTS`) is listed apart as unable to run, and no answer runs it. With no hook waiting the
    card only tells which hooks can't run, and its one answer is Acknowledge (Got It in the window).
  - Allow All, Allow Selected and Acknowledge also record the can't-run hooks the card listed, by hash (`acknowledgeHooks`, the app
    setting `trust.hook-acknowledgements.<projectId>`), all in the answer's write (`applyHookApproval`).
  - `session-setup/project-hooks-for-session.ts` raises the card when a hook waits or a can't-run hook's hash is not
    recorded (`acknowledgedHooks`), and lists every can't-run hook whenever it does. So an answered card comes back
    only for a hook that still waits or one that is new or changed, and no session waits on it. A Codex session
    reads no Claude hooks and raises none.
  - Both forms say a Full access chat runs the can't-run hooks. That is true because `fullAccessOptions`
    (`sessions/claude-query-options.ts`) loads the project's settings; change it together with the card's words,
    in `inbox/hook-approval.ts` and in the window (`apps/desktop/src/views/inbox/hook-approval.tsx`).
  - Every hook is shown whole, as JSON escaped through `visible()` (`inbox/repo-text.ts`), in the body and the
    detail alike, and approving stores that same text as the Trust summary, so what Settings › Trust lists is what
    the builder saw: never show less of a hook than its hash covers. Settings › Trust lists a project's approvals
    on `ProjectTrustDto.approvedHooks`, and `DELETE /projects/:projectId/hook-approvals/:hash` (`revokeHook`) takes
    one back; it is not builder-only, as it only narrows what sessions run.
  - Keep Off Until Changed stores a refusal by hash (`keepHooksOff`, the app setting `trust.hook-refusals.<projectId>`,
    the approvals' record shape) and approves nothing
    (`decisions/2026-12-13-a-kept-off-hook-stays-off-until-it-changes.md`). Only the builder may send it
    (`inbox/service.ts`), with `picks` that are unique, non-empty and each a runnable hook of the card's current
    detail; anything else throws `InvalidError`, which rolls the answer back and leaves the card open, so a stale or
    refreshed card can't silence another command. Like Not Now it records no acknowledgement.
  - A refusal beats an approval: session setup leaves a kept-off hook out of both lists (its `leftOut` reason names
    Settings › Trust) and raises no card for it, and `approveHooks` skips a kept-off hash. An unreadable refusal
    setting means none, reported through `onInvalid`. `ProjectTrustDto.keptOffHooks` lists them, and
    `DELETE /projects/:projectId/kept-off-hooks/:hash` (`askAgainHook`) removes only the refusal; while the hash is
    also approved it answers 409, so Ask Again never leaves an approved hook running unasked.
- The guard's `isEditTool`, which `rules.ts` asks, holds Claude Code's tool names; a Codex edit reaches the broker as one `Edit` per hunk. A new harness maps its edits to these names or adds its own.
