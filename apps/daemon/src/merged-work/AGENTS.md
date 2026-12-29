# apps/daemon/src/merged-work

Tasks whose work merged in a pull request 10db did not open
(`docs/architecture/decisions/2026-12-28-a-merged-pull-request-finishes-the-task-it-names.md`).

- A new way for 10db to start a Board task by itself asks the same-work gate first: through `startOnItsOwn` in
  `daemon/start.ts`, or the pull's `gate`. Not asked: the builder's Start, a sign-in repair, the fix runs `delivery/`
  adds to a batch, whose work is that batch's own, and what an answer just asked for: the follow-up of Run these now
  and the change task of an overridden assumption (`followUpDeps` in `daemon/start.ts`).
- One read covers the 50 closed pull requests updated last (`CLOSED_PULLS_READ`), so a declared line is missed when more
  than that close while the daemon is down. Mark Done covers those.
