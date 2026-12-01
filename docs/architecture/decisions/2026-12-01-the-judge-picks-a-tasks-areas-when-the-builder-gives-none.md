# The judge picks a task's areas when the builder gives none

- **Date:** 2026-12-01

## Decision

- A task's areas are optional on create: the New Task form, `POST /projects/:id/tasks` (`NewTaskInput`), the builder
  MCP's `create_task` and the 10db-task skill's `create`. A task is never stored without areas; `makeTask` fills them
  before the write, so `TaskInput` (what is stored, `areas` at least one) is unchanged.
- A create that names areas keeps them as given. A create that names none, in a project with more than one area, asks
  the judge once, before the task is written, a single-choice question (`task_area`): which of the project's areas
  does the task mostly work in? The options are the project's area names (never a hazard or isolate name); each
  option's criteria are the area's label and up to six of its globs. The state is the title, description and criteria,
  fenced as data. The wait is bounded by `JUDGE_TIMEOUT_MS`.
- The answer's area is the task's one area when its confidence meets the decision's floor. Otherwise (judge off for
  the project or the daemon, no Decisions account and no plan login to ask in, a timeout, an error, an answer below
  the floor) the task gets the project's catch-all area (`catchAll`, or an area whose globs are only `**`), and with
  no catch-all every area of the project (`areasForTask`). A project with one area gets that area and asks nothing.
- Why the areas are what they are is the call's own row in the judge call log (Settings › Decisions); no field was
  added to the task.
- Provider parity: the judge asks on whatever account decisions run on (OpenRouter, Anthropic, Bedrock) or, with none,
  in a one-shot session on the project's plan login. With none of these every task takes the fallback; nothing is
  refused.

## Why

People creating a task don't know or care what the areas are called (`repo`, `desktop-shared-2`), yet an empty claim
launches a lane that holds nothing. Asking the judge once for the one area is cheap and its words can map onto globs;
asking yes or no per area would cost up to 60 calls for a project like Ampsio's. One area is enough because a lane
that finds it needs more widens its claim with `request_claim`. When the judge can't say, a broad claim is the safe
error: it serializes lanes rather than letting them collide, which a narrow wrong guess would allow.
