# A lane resolves a pull request's conflict with its base before any card

- **Date:** 2026-12-04
- **Amends:** `decisions/2026-11-01-a-conflicting-pull-request-gets-its-base-merged-in.md` (a conflict git
  can't settle starts a session before it raises a card)

## Decision

- **When.** The catch-up of a conflicting pull request meets a conflict it can't settle. Which pull
  requests are caught up is unchanged. Starting CI again on a head without checks starts no session.
- **What.** A resolve step: a fix batch (`ci_fix_of`, `ci_fix_head`) on the pull request's own branch, with
  one task 10db files, marked by the app setting `conflict_resolve.<batch id>`. The task names the files,
  quotes what the pull request's tasks and the base's newer commits meant, and asks for the related
  typecheck and tests (`delivery/conflict-resolve.ts`).
- **How it runs.** As any lane does: the project's accounts and model rules, the lane sandbox, the commit
  tool, restart recovery and the daily ceiling for work 10db starts itself. It runs the implement step
  only, with no review step. Its launch merges `origin/<base>` into its copy, leaving git's markers in the
  files, and the session resolves them. It asks the builder only when the two sides can't both hold.
- **Shipping.** The project's gate or pre-check runs on the result, and 10db pushes it onto the pull
  request, never forced. Guardrail and watchpoint holds apply. A resolve step is never pushed without its
  base. It then merges as the pull request would have.
- **CI fixes.** A resolve step counts against no CI fix limit. CI fixing waits while one is unfinished, or
  was made for the same head, and a resolve step waits while a CI fix is unfinished.
- **Cards.** None while it works: the tasks carry a notice. A card is raised only when the session or its
  ship fails, once, and it names the files and what was tried. Where no session can be made (a fix was
  already made for this head, the batch's kept worktree holds the branch, the copy can't be cut), the
  conflict card says why.
- **A failed step, then a new head.** A failed resolve step never counts as running. While the pull
  request stays at the head it was made for, it stays too, with its card and Retry. Once the head moves,
  the next catch-up or CI fix ends it (`delivery/conflict-resolve-end.ts`): its batch is abandoned, its
  cards close and its worktree goes, uncommitted files saved first. A branch that still holds 10db's
  unpushed merge goes back to the step's head. That merge and every commit on it, the builder's too,
  stay at `refs/10db/<worktree level>/superseded/<batch id>`. A checked-out branch, or a merge the pull
  request holds, is left alone. A new conflict then gets a new resolve step.
- **Providers.** A resolve step is an ordinary lane, so it works the same on a Claude plan, Claude through
  Bedrock or an API key, and a ChatGPT/Codex plan.

## Why

On 2026-12-04 PR #1348 conflicted with `main` after #1347 merged: both had edited one export list. 10db
raised a card, and the coordinator merged by hand. Parallel lanes of one project make such conflicts
common, and reading both sides' intent is work an agent does.

A fix batch needs no migration and brings everything a lane has. Turned down: a one-off session inside the
catch-up job (no lane sandbox, commit tool, provider choice, visibility or restart recovery); reopening the
shipped batch (its tasks are done, and its path to a merge step expects a batch that is shipping); merging
with markers in the catch-up's own worktree (the catch-up puts an unpushed merge back). A review step was
left out: the gate or pre-check, CI and the holds still read the result.

The cost of reusing the fix batch's columns: a head that already had a CI fix takes no resolve step, and
gets the card.
