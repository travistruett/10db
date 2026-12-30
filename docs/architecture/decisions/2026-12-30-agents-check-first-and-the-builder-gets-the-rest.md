# Agents check first, and the builder gets what they can't

- **Date:** 2026-12-30
- **Amends:** `decisions/2026-12-17-an-unproven-criterion-is-placed-before-a-fix-task-is-filed.md` (its "Builder" class,
  and "a fix task whose run changed nothing ends its chain") and
  `decisions/2026-12-01-frontend-work-gets-an-agent-browser-qa-step.md` ("until a better way to decide human against
  agent QA exists")

## Decision

A step reaches the builder's QA checklist for one of three reasons, and each step says which under it:

- **Only the builder can check it.** A closed table (`acceptance/hands.ts`, `needs`) names a real device, the Mac
  outside the sandbox, their own account, this Mac under load, a live or paid run and a published release. These go on
  the list whatever an agent says. A matter of taste is still a product call, asked during the run.
- **No agent could.** A criterion that asks for a hand check, a sign-in or a browser is an agent's to try first. A build
  or QA step writes `Checked: <criterion> :: <what it did and saw>`, or `Checklist: <criterion> :: <why it could not,
  and how the builder does>`. Only a `Checked:` line keeps the criterion off the list, and none counts from a run with a failed step, or whose
  review or QA ended refused. With neither line, the step says that no agent checked it.
- **The builder asked.** A task's Have Me Check This (`builderChecks`, from the project's Have Me Check Every Task when
  the task is made) puts its criteria on the list when it lands, or at once when it has. Stopping takes the unticked
  ones off.

When a fix task finds nothing to change, one more agent is asked to check rather than build, inside the three rounds a
chain already has. What it can't show either goes on the list once, on the task the builder knows, with its reason.
One that is already on the list is left there.

Nothing waits on the list: no merge, deploy or later task. It works the same on every provider, because the lines are
plain text in the step's report.

## Why

The list held everything whose words matched the table, whatever an agent had seen, so the builder was handed checks a
QA step had just made in the running app, with no reason why. They asked for the opposite: agents do the QA, the list
says what needs a person and why, and they can ask to check something themselves.

A positive line is required, rather than the absence of a complaint, because a wrong "checked" hides a gap and a wrong
"not checked" costs the builder one look. The diff's own reading (`acceptance`) is not enough for the same reason: it
reads code, and these criteria ask for the app.

Turned down: holding the merge for a check the builder asked for, which would make a forgotten tick stop the work; and
a round beyond the three, which would let one criterion cost four lanes.
