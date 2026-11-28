# A session started to discuss a goal may add tasks under it

- **Date:** 2026-11-28

## Decision

A goal's page has Discuss (`POST /goals/:goalId/discuss`, `apps/daemon/src/goals/discuss.ts`): it starts a Plan
session in the goal's project whose first message names the goal by title and id and tells the agent to read it
with `get_goal`. That session's Plan may add tasks under the goal (`propose_plan`'s `additions`), as a Plan
already could for a goal its own conversation converted. `PlanWorld.takesAdditions` is the one check, used by
validation and by Convert's re-check; it also requires the discussed goal to still exist in the plan's project.

- The link "this plan discusses goal X" is the app setting `goal-discussion.<planId>`
  (`packages/db/src/store/goal-discussion.ts`), not a `shape_links` row: `shape_links` says which conversation
  made a goal, so `GET /goals/:id/shape` and Planned in keep naming the session that made it. An added task's
  `shape_links` row carries only its task, so `GET /tasks/:id/shape` names the discussing session.
- Undo Accept in the discussing session takes back only the tasks its Accept added; the goal is never in its
  reach. The making session's Undo Accept is refused while a discussion's task is live under its goal, as for any
  goal that holds a task the Accept didn't make.
- Several sessions may discuss one goal; each has its own setting and its own Undo.

## Why

The builder asked for a way to "open a session to discuss or re-discuss further work on the goal", with the goal's
context put in. Sessions read goals since `get_goal` and `list_goals` became chat tools on every account kind, so
the brief carries only the title and id. A column on `shapes` would clean itself up when a goal goes, but it costs a
migration, and only one open pull request may add migrations at a time; the app setting has precedent
(`shape.oneWayPaths.<projectId>`, `cutting_tasks.<batchId>`) and is read through zod. Its keys are never deleted:
they are tiny and looked up by plan id. Allowing any open goal of the project was turned down as wider than the
flow needs: a Plan adds only where the builder sent it.
