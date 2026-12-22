# A larger task starts one model up where the picked one keeps stopping

- **Date:** 2026-12-22

## Decision

A task with three or more acceptance criteria whose plan starts by building moves its implement steps one model up when
the model routing picked keeps stopping on such tasks in that project. `team/start-record.ts` is the rule: at least 10 of
the project's ended runs in the last 60 days, one in five or more of them stopped. A run counts as stopped when 10db has
a stopped-run record of it, when it ended rejected or with nothing built, or when one review rejected it three times.

- Only runs that started by building count, on the model their first session was asked to run. Work 10db filed for itself
  is left out.
- A pinned model, one the builder named, the strongest and the budget ceiling all hold, as `escalateStep` has them. The
  step's reason says how many of how many stopped.
- The record ages out: with no new starts on the weaker model it is empty after 60 days, and that model is tried again.
- It works from 10db's own records, so every kind of account has it.

## Why

- In Ampsio the balanced tier's model stopped on 17 of 41 such tasks and the next one up on 0 of 42. In 10db's own
  project the same tier's model stopped on 1 of 233, so a rule for every project would only have cost more there.
- Turned down: splitting tasks by their count of criteria, because the same sizes finish on the stronger model; and moving
  tasks that plan first, whose build has a stronger model's plan to work from.
