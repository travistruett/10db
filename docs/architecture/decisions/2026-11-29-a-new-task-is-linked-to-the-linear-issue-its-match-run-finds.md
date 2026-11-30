# A new task is linked to the Linear issue its match run finds

- **Date:** 2026-11-29

## Decision

- In a project that works from Linear, every new task with no Linear link of its own or of the task it follows
  up gets a match run: the reporter's read-only session, given the task's title, description and criteria and
  the team keys of the project's linked issues, searches the open issues and answers with one issue or none.
- A project works from Linear when its Linear reporting is not blocked and at least one of its tasks is linked
  to an issue. Reporting defaults to on, so "on" alone would open match sessions in projects that never used
  Linear.
- The session is the judge. 10db links only an answer marked confident whose issue key, Linear id and URL
  name the same issue in what Linear itself returned to that run: one issue object there must carry that key
  and that id, and that URL when it has one. A made-up issue links nothing, and neither does the key of one
  issue with the id of another, which would report the task on an issue another task may hold (the reporter
  writes by Linear id, while the store's one-task-per-issue check reads the key).
- An issue is held by one task in a project: the store refuses a link to an issue another task holds, and the
  `tasks_external_idx` unique index backs the refusal. The link is re-checked inside the write, so a builder's
  link made while the run read Linear is kept.
- The store records no task's creator, so the builder's own new tasks are matched too, not only agents'.
- A task left unlinked shows **Not in Linear** on its Board card. Its drawer can name an issue (a key or a URL,
  read and checked the same way, and its key must be the one named) or ask 10db to look again. A task's own
  link can be removed; nothing matches that task again, since only task creation starts a run.
- It works on every provider: the run is the same reporter session on Claude and Codex, reading Linear through
  whatever Linear server the account has. An account with no Linear gives no match, and the task shows as
  unlinked.

## Why

Measured on Ampsio, 28 of 84 done tasks had a Linear link: tasks filed by agents (follow-ups, splits,
plan-import, the task skill) were almost never linked, so their work never reached Linear. A session already
reads Linear for the reporter and the lane snapshot, so matching reuses it instead of a daemon-side Linear
client. A wrong link reports a task's progress on someone else's issue, so a guess that is not confident, or
not backed by what Linear showed, links nothing and leaves the choice to the builder in the drawer.
