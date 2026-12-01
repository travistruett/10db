# The judge picks a task's areas when the builder gives none

- **Date:** 2026-12-01

## Decision

- A task's areas are optional on create: the New Task form, `POST /projects/:id/tasks` (`NewTaskInput`), the builder
  MCP's `create_task` and the 10db-task skill's `create`. A task is never stored without areas; `makeTask` fills them
  before the write, so `TaskInput` (what is stored, `areas` at least one) is unchanged.
- A create that names areas keeps them as given. Otherwise the pickable areas are the project's areas except the ones
  in `project.isolate` (those send a task to a separate copy); a project whose areas are all isolate ones offers all of
  them. With one pickable area the task gets it and nothing is asked. With more, the judge is asked once, before the
  task is written, a single-choice question (`task_area`): which area does the task mostly work in? The options are the
  pickable area names (never a hazard or an isolate name); each option's criteria are the area's label and up to six of
  its globs. The state is the title, description and criteria, fenced as data. The call runs after the create's landing
  branch check; the kind and rigor checks run inside the write and so after it.
- The answer's area is the task's one area when its confidence meets the decision's floor, 0.5 by default (a wrong area
  costs a `request_claim` mid-run, not a wrong merge). Otherwise (judge off, no direct Decisions account, a timeout, an
  error, an answer below the floor) the task gets every pickable area (`areasForTask`). A project's catch-all is not the
  fallback: it holds only the paths no other area matches, so it would be the narrowest claim, not the broadest.
- Why the areas are what they are is the call's own row in the judge call log (Settings › Decisions); no field was
  added to the task.
- Provider parity: the judge asks on a Decisions account that answers directly (OpenRouter, Anthropic key or Bedrock).
  A plan login, as the Decisions account or as the project's own account with none set, is not used: a one-shot CLI
  session is too slow for a create, so `task_area` is not asked on the session route and the task takes the fallback at
  once. Every provider creates tasks; Settings › Decisions says the decision needs a Decisions account.

## Why

People creating a task don't know or care what the areas are called (`repo`, `desktop-shared-2`), yet an empty claim
launches a lane that holds nothing. Asking the judge once for the one area is cheap and its words can map onto globs;
asking yes or no per area would cost up to 60 calls for a project like Ampsio's. One area is enough because a lane
that finds it needs more widens its claim with `request_claim`. When the judge can't say, a broad claim is the safe
error: it serializes lanes rather than letting them collide, which a narrow wrong guess would allow. Isolate areas stay
out because claiming one moves the task to a separate copy, a placement the builder didn't ask for.
