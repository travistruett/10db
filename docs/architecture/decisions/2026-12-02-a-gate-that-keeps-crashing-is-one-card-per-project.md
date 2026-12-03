# A gate that keeps crashing is one card per project

- **Date:** 2026-12-02
- **Amends:** `docs/superpowers/specs/2026-12-02-a-card-names-its-cause-design.md` §3 (the Gate crash row), §5 and §8 stage 3, which this builds without the folder cause

## Decision

- A project has one gate-crash card, folded under `cause:gate-infra:<projectId>` and decided by the builder
  (your hands). It opens when a run's or a ship batch's gate is held to rerun every 15 minutes after the same
  infrastructure line failed another run within the hour (`gateBlame`, row 6), with that run's crash line
  already on it. A later crash joins it as a line keyed by its run; a repeat changes nothing.
- It closes, resolved by 10db, once two gates of the project have passed since it opened
  (`gate-crash-sweep.ts`, once a minute), or when the builder answers it. Closing remembers when; a card that
  opens again within 24 hours carries `noPush` and `shouldNotifyOpened` says no.
- Its first answer, and its recommendation, is Run Gate Again: it ends the wait of the project's runs whose gate
  is held for a crash (`Runner.releaseHeldGates`), unless a stop is under way. Keep Waiting closes the card and
  changes nothing.
- The folder cause (`cause:folder:<projectId>`), `ProposalKind.Workspace` and the `propose` tool's workspace text
  are not built; stage 3's other parts are dropped for now.
- The card is 10db's own bookkeeping, the same on every provider: the gate is the project's command on a Claude
  plan, Bedrock, an API key and a ChatGPT/Codex plan alike.

## Why

A crashed gate (a dropped database connection, a type checker that dies) is the machinery, not any task's work,
and every run that trips on it was getting its own card. One card per project says it once and offers the one
thing the builder can do about it. Only the gate-crash cause was cut from the larger change; the folder cause
rests on holds and claim writes that are separate work.
