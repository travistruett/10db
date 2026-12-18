# A spec file is one journey, and its cost is reported

- **Date:** 2026-12-18
- **Amends:** `decisions/2026-11-18-tests-cover-core-behavior-and-escaped-bugs.md` (its e2e line, a feature extends a core e2e flow)

## Decision

A spec file is one journey, on its own daemon. A user-visible feature extends the journey it belongs to while that
file stays under about 90 s on CI in the pull request test report, and otherwise starts a new file. A test stays
inside Playwright's default 120 s limit; one that cannot is cut into stages (a serial block) and never given a longer
limit. A feature adds no accessibility scan. The test report shows e2e seconds per spec, and a rise is a cost the
pull request explains, not a failure.

This replaces, by their words:

- `apps/desktop/e2e/AGENTS.md`: "At most about thirteen" core flows, "a new spec is a new flow only when a builder's
  journey is missing here; otherwise it extends one of these", and "a flow that adds minutes folds into one that
  exists".
- `.claude/rules/testing.md`: "a user-visible feature extends a core e2e flow". The implementer and plan-reviewer
  agent files say "an extended e2e journey" to match.

## Why

The cap, with a feature extending a flow, grew e2e from 322 s to 1,409-2,316 s in five weeks (testing architecture
audit, item 12 and question 5, the builder's default taken). Each flow became a long file that every feature in its
area piled onto.

Files are independent now: each has its own daemon (`decisions/2026-12-14-e2e-jobs-run-two-file-groups.md` and the
per-file daemon fixture), so a new file costs a start, not a shared state. About 90 s keeps each worker's floor low,
and the per-spec seconds in the report
(`decisions/2026-12-18-the-test-report-shows-e2e-seconds-per-spec.md`) show where a file stands.

Turned down:

- A failing time budget, for runner noise (the per-spec report decision).
- A longer limit for a long test: it hides the cost the report is there to show.
- Keeping the cap on flows.

The tests that still set 300 s in the `sessions*.spec.ts` files are cut by the audit's item 2, not here; until then
the rule binds every test a change adds or touches.
