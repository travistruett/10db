# Frontend work gets an agent browser QA step

- **Date:** 2026-12-01
- **Amended by** [A late page report can still get a replay](2026-12-21-a-late-page-report-can-still-get-a-replay.md)
- **Amended by:** `decisions/2026-12-08-a-qa-lane-reaches-the-runtimes-app.md`, for the QA step starting the copy's app
- **Amended by:** `decisions/2026-12-08-a-copy-tasks-before-is-shot-in-its-own-copy-before-its-first-session.md`, for a copy task's late before
- **Amended by:** `decisions/2026-12-07-a-pull-request-copys-pictures-come-from-its-own-app.md`, for a pull-request copy's pictures

## Decision

Browser QA by an agent is the default for anything that touches the frontend, on every project. Until a better
way to decide human against agent QA exists, no human gates Done or a deploy; people handle only the decisions
and vagueness an agent raises.

- A task of the `ui` kind (from rules or the judge) runs a QA step at every rigor: the seeded kind adds it
  (`addsSteps`), and an install that seeded the kind earlier gets it once (`kinds.ui-qa-seeded`); a builder who
  clears it afterwards keeps it cleared.
- A run whose change turns out to touch the frontend gets a QA step added after its implement step passes, by
  the same path as a forced Review, with a notice naming why. The frontend is a file in a page or shared area,
  or, when the project marks none, a file with a UI extension (`tsx`, `jsx`, `vue`, `svelte`, `astro`, `html`,
  `css`, `scss`). Tests, `e2e/` files and Markdown never count. A run with a fixed plan is exempt. In code:
  `runner/forced-qa.ts` (`qaForcedBy`, pure) names the file, `qaRoutingAfter` reads the changed files (a git
  failure leaves the plan alone), and `withSafetyNet` inserts the step after the last review, or straight after
  the build, with one `steps-added` notice.
- A change that is only Markdown still skips QA, including a QA step planned straight after the build.
- The QA step is read-only, with one exception: it may run the project's app start command, where copies run their own app (`copyStartCommand`), exactly and alone
  (`GuardInput.appCommand`), because the lane browser reaches only servers the lane started. Every other guard
  rule and the judge still see that command. A project whose copies run no app of their own gets no exception; its QA step
  checks by reading and lists what it could not drive. With the lane browser it signs in as the persona each criterion names (the
  project's dev-login test user when none), makes synthetic data through the app's pages, checks each
  criterion, keeps a screenshot per criterion on the task, and names each flow with `report_pages`, which a QA
  step may now call, so the flow is replayed into a GIF. The routes it reports are pictured after the change,
  and a copy task's late before (taken at Done from the shared app, which still runs the old code) takes them
  too, so they pair into a before/after composite. A Your-folder task has a before only of the page areas it
  names, since the builder's folder changes as soon as the lane writes. An unmet criterion rejects and sends the run back to
  its build session within the rigor's review rounds; every criterion met ends the run Done with no card.

## Providers

| Account                   | Behaviour                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| Claude plan               | The step, the persona, the lane browser and `report_pages` as above.                                     |
| Claude via Bedrock or key | The same: routing, persona, browser tools and evidence do not depend on the account.                     |
| Codex (ChatGPT plan)      | The same. A tool result may drop a screenshot's image, so the brief points to `view_image` for its path. |

A lane with no browser (no lane sandbox), or a project whose copies run no app of their own, still runs QA: it checks by
reading, lists the criteria it could not exercise under "Not verified here", and does not reject for that. The
app-start exception is in the shared guard, so it holds the same on Claude and Codex lanes. A task in a separate
copy of a pull-request project takes no pictures today (pictures cover pass pages, Your-folder tasks and local
copies), so its QA evidence is the screenshots alone until a follow-up pictures those tasks too. 10db never asks
the builder to move a project to another provider.

## Why

The builder's rule of 2026-12-01: QA was only in the Critical row, so most screens shipped with no one using
them. A QA step that uses the app finds what a diff review cannot. Ampsio's MVP comes first, and 10db has the
same default. Deciding by what the change edits, not only by the task's kind, covers work the judge did not
size as UI.

Turned down: a per-project toggle (the builder clears `addsSteps` on the `ui` kind); implying `ui` from any page
area a task names; a human card after QA; changing QA's model tier.
