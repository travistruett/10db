# A late page report can still get a replay

- **Date:** 2026-12-21
- **Amends** [Frontend work gets an agent browser QA step](2026-12-01-frontend-work-gets-an-agent-browser-qa-step.md)

## Decision

Give implement and QA steps the configured page paths. On an ordinary task show which
paths have usable before pictures and which reported pages still need a story. A path
alone cannot create a before. For a tab or dialog, start on a page the test login can
reach, drive the controls and end on the changed control or text. A result already
visible can use a single `wait_for`. Only a successful replay can supply a GIF.

The `report_pages` answer includes `needsStory`, the accepted routes with neither a
usable before nor a recorded story. Older answers default to an empty list. Reuse the
picture verdict's readiness and run checks, and require a viewport and theme still in
the project's capture settings. An agent can supply the missing story on its next call.

After a build that could affect the app, if a reported page of this run still lacks
both, the runner adds the usual QA step after review when none follows. This can cost
one extra agent step. It leaves fixed plans and pass turns alone. An unreported backend
change alone does not trigger QA. The ordinary QA answers still apply when the change
does not show or cannot be reproduced.

Ignore test, documentation and CI files in direct page matches as well as the fallback
to named pages. This includes pytest modules under test directories. Explicit page
reports keep their existing precedence. Count actual PNG and GIF uploads in the
delivery log and distinguish a text-only post from an upload.

A replay can start on a list and end on a detail page shown in the comparison. When
a task has a replay, omit the generic missing-story notice for its other changed
routes. Keep specific failures, missing files and waivers. A replay without a
before is labeled as a replay. The comparison caption names a section once when
its heading repeats the region name and favors one complete change over two cut short.

## Why

A backend change can surface on a page that nobody named until after the edit. The run
used to accept the route, take an after, and finish with no QA step or replay. The
pictures channel then got only a note. A task's private QA screenshots stay private.

Keep record choice explicit. A page pattern like `/accounts/[id]` cannot supply a
before until a concrete path is known. Loading an arbitrary record may trigger app
actions. For a detail first reached during QA, replay the steps from the list.

## Evidence

- `runner/runner-gate.test.ts` exercises the missing QA step and a Python test-only repair.
- `mcp/mcp.test.ts` reports a page, supplies its story and checks rehearsal feedback.
- `pictures/picture-routes.test.ts` checks both ways a test could pick an unrelated page.
- `delivery/pass-pr.test.ts` follows a late page with and without a replay into the Slack client.
