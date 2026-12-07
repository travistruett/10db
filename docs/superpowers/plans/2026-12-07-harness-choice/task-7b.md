# Task 7b: the pair at resume and at start, moves, conversations, the refused-pair fallback

Read the plan index's Brief, Global Constraints, Interfaces and the state table first. Then read task 7a's
report. Decision: "The project chooses the harness, per account" and the refused-pair bullet under "One table
decides".

## Files

- `apps/daemon/src/runner/runner.ts`:
  - `actionOnAnotherAccount`;
  - the start path, where the resume decision (`resumedSessionOf`), the read-back hold and the re-check after
    it (`getProject(db, row.projectId).accountId !== ctl.accountId` → `moved`) straddle the harness read;
  - `ctl` gains the resolved harness beside `accountId`.
- `runner/next-action.ts`: the doc comment on `nextActionOnAnotherAccount` becomes harness-neutral.
- `accounts/moves.ts`, `accounts/move-back.ts`, the usage-limit move.
- `conversation/explore-engine.ts`: before a conversation's turn resumes a session, compare that session's pair
  with the turn's.
- The runner's start, where the pair is resolved into `ctl`: the refused-pair Inbox item.
- `packages/contracts/src/accounts.ts`: remove `harnessOf` and `requireHarness`.
- `apps/daemon/src/accounts/AGENTS.md`, `runner/AGENTS.md`, `conversation/AGENTS.md`.

## Behaviour (state table: every row)

- **Resolve the pair once per start.** `ctl` holds `(accountId, harness)`.
  - `actionOnAnotherAccount` compares the resumed session's `(accountId, provider)` with it.
  - The re-check after the read-back hold compares the pair with the project's pair now, and returns `moved`
    if either changed.
- **Moves** land on `(target, projectHarness(project, target))`. This covers the fallback, the move back and
  the builder's move card. `moveTargets` leaves out a target whose `projectHarness` is null, as today.
- **Conversations.**
  - Today a conversation that moved accounts relies on the failed-resume fallback (`explore-engine.ts`,
    around 526–533).
  - After this task, a turn whose last session ran on another pair starts fresh on purpose, through the same
    path the failed resume takes. It no longer tries a resume across harnesses first.
- **Refused pair.** `projectHarness` (task 6) already falls back to the kind's first harness, so every reader
  agrees and the project keeps running.
  - When the runner's start resolves the pair, a stored entry that `harnessRule` refuses raises one Inbox item,
    keyed by project and idempotent.
  - The item names the account, the stored harness and the rule's `why`.
- **Remove** `harnessOf` and `requireHarness`. Typecheck proves no caller is left.

## Tests

None new. On a Claude-to-ChatGPT move the harness changes along with the account, so no test can tell the pair
compare from today's account compare. The harness half stays unguarded until a kind allows two harnesses, and
the existing account-move tests guard the account half. Say so in the pull request. Run `vitest related` on the
changed files, plus typecheck and lint.
