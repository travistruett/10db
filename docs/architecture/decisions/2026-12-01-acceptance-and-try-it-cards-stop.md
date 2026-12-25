# Acceptance and Try it cards stop

- **Date:** 2026-12-01
- **Amends:** `~/Agents/notes/10db/specs/2026-12-01-a-linear-project-runs-to-done-design.md` (the Out of moves row: "A coordinating agent can take it")
- **Amended by:** `decisions/2026-12-24-the-inbox-holds-only-what-is-the-builders-to-decide.md`, the Out of moves card for checks still unproven, or whose fix task was cancelled

## Decision

A finished run raises no Acceptance card and no Try it card for what stayed unproven.

- **At the gate** a run that goes on with an unproven criterion records it on the acceptance evidence row and
  asks nothing. The one card it can raise is a product-call card: the existing Acceptance kind, declared as
  Product and Taste, worded as "Your call", for a criterion only the builder's call can settle. The run still lands.
  Its answers are unchanged, so only the builder, or an agent the builder delegated Acceptance to, can Accept or
  Drop it. A run with no commits raises none; its `nothing_built` card says why.
- **A criterion no lane can prove and the builder couldn't judge better** (flakes, load, many runs) is a notice in
  Activity, "Recorded as unproven". It is never sent back and never asked.
- **A criterion still unproven when the change lands** is filed as a fix task by the landed sweep, and after a task
  and two fix tasks the builder gets one "Out of moves" card. Fix rounds count along the follow-up chain.
- **Steps only the builder can try** go on a QA checklist, added when the change lands. For 10db's own repository
  the checklist no longer waits for the installed build.
- **A fix task the builder cancels** brings back one Out of moves card; it is never filed again silently.
- **A loop run in a project with no gate** is read by the acceptance check at the end of its last Implement step, as a
  gated run is, and lands with no Check card, with the reason "no gate: verified by its steps". Its plan gate asks
  only for a call the plan or its review names; doubt sends the plan back to its planner within the rigor's rounds,
  then goes ahead. A change that touches a guardrail file and lands outside a pull request still waits on one Check card.
- **Cards already open** stay answerable: `applyAcceptanceAnswer`, `acceptedCriteria` and the refusals in
  `InboxService.answer` are unchanged.

The Unproven out-of-moves card is the builder's alone. This departs on purpose from the spec's "A coordinating
agent can take it": More and Change go past the round limit, and Drop lowers the bar, so no agent answers it.

## Why

The builder was asked questions a lane could answer, or that nobody can. A card for an unproven criterion made the
builder the last proof step on every run. A fix task is the same work done where it can be done, and a card
remains only for what is the builder's: a product call, or a spent budget.
