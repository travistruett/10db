# An automatic eval that doesn't fit today's eval allowance is skipped, never waited for

- **Date:** 2026-11-28
- **Amends:** `decisions/2026-11-28-a-daily-eval-allowance-lets-10db-run-live-evals-unattended.md`

Designed, not built.

## Decision

An automatic eval whose estimate is over what is left of the project's eval allowance today is skipped, and the task
goes on to its next step. Its line on the task says why and carries Run: "Eval not run: today's allowance is spent ·
Run", or, when the estimate is over the whole allowance, "Eval not run: costs about $X, over the allowance · Run".
One Inbox item per project and local day, "n evals skipped today", is updated in place; when any skip was the
allowance's it carries Carry On Today, which adds one allowance for later evals that day. A skipped eval is never
started later by itself.

The allowance has its own day key (`evalAllowanceDayKey`) and its own carry-on count, apart from the daily
ceiling's. Spent today is the settled spend of the day's evals plus each unsettled eval's key limit. The design is
`~/Agents/notes/10db/specs/2026-11-28-10db-live-evals-design.md` §2.

## Why

Unattended work never waits on a person, and AGENTS.md says unattended work skips what crosses a limit, finishes
the rest and leaves one Inbox item. Waiting was turned down: it holds a task the builder started until midnight or a
click, and an eval over the whole allowance would never fit and raise a card every day. Sharing the ceiling's
`carryOns` was turned down: a Carry On Today for fix tasks would also raise the eval allowance. The builder was away
when this was asked; the call was made on the rule above, and the builder can change it.
