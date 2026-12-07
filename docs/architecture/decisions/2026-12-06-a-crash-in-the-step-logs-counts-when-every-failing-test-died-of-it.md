# A crash in the step logs counts when every failing test died of it

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-12-02-a-gate-failure-is-charged-to-whoever-caused-it.md` (a crash was read from the
  gate's output alone)

## Decision

When a failed gate's output shows no infrastructure line, the lane and ship gates read its failing steps' logs
(`delivery/gate-crash-logs.ts`). It is a crash only when every failing step names a failing test and every one of
those tests died of an infrastructure line: the `E` lines of its pytest block (the short summary line when the
log has no blocks), or the reason under its vitest `FAIL` line. The matched line is added to the end of the
output, so the blame table, the gate evidence and the two-run rule read it as they read any other crash.

A log from another test runner, or one 10db cannot read, leaves the failure as it was.

## Why

A gate that sends each step to a log prints only the log's name, and 10db keeps the last 4096 bytes of the
output, so a dropped connection in the log cost the run an attempt.

Turned down: matching anywhere in a step's log (a passing test that logs a dropped connection would rerun a real
failure free).
