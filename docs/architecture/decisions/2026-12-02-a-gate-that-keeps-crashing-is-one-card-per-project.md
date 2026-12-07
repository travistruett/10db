# A gate that keeps crashing is one card per project

- **Date:** 2026-12-02
- **Amends:** `~/Agents/notes/10db/specs/2026-12-02-a-card-names-its-cause-design.md` §3 (the Gate crash row), §5 and §8 stage 3, which this builds without the folder cause

## Decision

- A project has one gate-crash card, folded under `cause:gate-infra:<projectId>` and decided by the builder
  (your hands). It opens when a run's or a ship batch's gate is held to rerun every 15 minutes after the same
  infrastructure line failed another run within the hour (`gateBlame`, row 6), with that run's crash line
  already on it. A later crash joins it as a line keyed by its run; a repeat changes nothing.
- A run whose gate crashed twice before any other run hit the line was charged as its own failure and has a
  failed-run card. When another run's crash then holds, `gateBlame` hands that run's id over (`peers`), and the
  card takes it as a line and closes the run's failed card (`gate-crash-peers.ts`), so the count is of every run
  that crashed and no task keeps a card of its own for it. The run stays failed, with the attempt it lost.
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
