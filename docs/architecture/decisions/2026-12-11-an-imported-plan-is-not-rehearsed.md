# An imported plan is not rehearsed

- **Date:** 2026-12-11
- **Amends:** `decisions/2026-11-19-plan-becomes-part-of-sessions.md`, where it drops every "imported, re-import to
  change it" refusal

## Decision

`POST /shapes/:shapeId/rehearse` refuses a plan that was imported, with "This Plan was imported. Re-import to change
it.", and the Plan menu leaves Find Open Questions off it. Every other refusal the earlier decision dropped stays
dropped: its session still files rows with `propose_plan`, and Plan Review and Design Review still run.

## Why

An imported effort arrives reviewed, with its findings and questions in the bundle, and its record view and Accept
offer no rehearsal. The task that asked for the daemon to match was written before the refusals were dropped, and
the choice between the two was put to the builder, who had not answered when this was written. Turned down for now:
leaving rehearsal open, which keeps imported plans like every other and is the smaller reading of the earlier
decision.
