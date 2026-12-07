# A project chooses the harness for each account it runs on, from one table of allowed pairs

- **Date:** 2026-12-07
- **Supersedes:** `decisions/2026-11-21-accounts-store-their-harness.md`, its first bullet (the harness stored on
  the account). Its second bullet (the Gateway kind removed) stands.

## Decision

- **The project chooses the harness, per account.** A project stores `harnesses`, a map from account to harness.
  The harness a project runs on an account is that account's entry, else the first harness the account's kind
  allows (`projectHarness`). Settings sets two entries: the main account's and the backup's. A move to any
  account, for a usage limit, back from one, or by the builder, lands on the target account's entry, so a
  Claude-plan project can still fall back to Codex on a ChatGPT plan.
- **Accounts no longer store a harness.** `accounts.settings.harness` is removed. An account's own errands
  (its sign-in, identity probe, model list and MCP sign-ins) run on its kind's first harness (`signInHarnessOf`).
- **One table decides which harness may run on which account kind:** `HARNESS_RULES` in
  `packages/contracts`, keyed by every kind and every harness. Each pair is allowed, or refused with a limit
  (`terms`, `unsupported` or `not_chosen`) and the sentence Settings shows. The store refuses a refused pair
  when it is written, and the launcher refuses it again before a session starts. Adding a harness means
  deciding its pair with every kind, and adding a kind means deciding it with every harness. Typecheck fails
  until each is decided.
  - A stored pair that a later release refuses doesn't stop the project. It runs on its kind's first harness
    and leaves one Inbox item.
  - Every kind keeps at least one allowed harness.
  - A task that stops to wait on the builder is a bug
    (`decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md`).
- **How a harness behaves is one daemon table:** `HARNESS_TRAITS` (`apps/daemon/src/sessions`), keyed by
  harness. Code outside the single-harness adapter files never compares a harness with `===` or `!==`: it reads
  a trait, switches exhaustively, or asks the adapter. A lint rule enforces this.

## Why

- **Per project, not per account.** The builder wants to pick a harness when setting up a project. One
  account kind can run more than one harness: OpenRouter or an Anthropic key could run Codex or FreeHand, and a
  Gemini API key could run AGY or FreeHand. With the harness stored on the account, using two harnesses on one
  key would need two accounts, two caps and two copies of one secret.
- **Per account within the project, not one per project.** One harness per project would remove falling back
  from a Claude plan to a ChatGPT plan, which the ChatGPT-plan spec made a goal
  (`~/Agents/notes/10db/specs/2026-11-05-10db-chatgpt-plan-design.md`, Goals). A map also makes every kind of move
  land on a known harness, with no `moved_from` harness column.
- **A table that has to be filled in.** Provider terms forbid some pairs: a Claude plan's login works only in
  Claude Code, and Google's consumer Gemini login works only in AGY unmodified. These are hard limits on
  sending data out under someone else's credential (`decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md`).
  A table keyed by both types means each new pair is decided once, on purpose, with its reason.
- **Turned down:**
  - Keeping the harness on the account and adding a picker there. One account still couldn't run two harnesses.
  - One harness per project. It loses cross-harness fallback.
  - Leaving binary harness checks in place. The branch-site inventory found 45 sites where a third harness would
    silently get Claude's behaviour. One of them would run the Linear reporter with no lane sandbox. That is
    safe for Claude, whose reporter has no built-in tool, but not for a harness that has one.
