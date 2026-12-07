# A daily eval allowance lets 10db run live evals unattended

- **Date:** 2026-11-28

## Decision

10db runs a suite's live arm by itself when a run's change touches the suite, without a click, within a per-project
daily eval allowance ($5 by default, Settings › Billing). The builder turns it down or off; a suite can be set to
click only. The design is `~/Agents/notes/10db/specs/2026-11-28-10db-live-evals-design.md`. Until its slices are built,
every live run stays a click (`2026-11-25-10db-evals-design.md`, slice 5).

## Why

A task that stops to wait on the builder is a bug, and a change to LLM work has no evidence until its eval runs on
real model calls: the Ampsio document-facts task stopped for exactly that. Every live run a click was turned down for
that reason. Counting eval spend against the daily ceiling was turned down: eval calls go on the project's own
product key, not 10db's account, and a shared measure would let fix tasks and evals starve each other.
