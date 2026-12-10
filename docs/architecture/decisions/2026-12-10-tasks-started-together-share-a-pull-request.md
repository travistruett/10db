# Tasks started together share a pull request

- **Date:** 2026-12-10
- **Amends:** `decisions/2026-10-27-batch-start-answers-an-array.md`,
  `decisions/2026-10-27-worktree-mode-per-project.md` (one batch per task) and
  `decisions/2026-11-13-the-judge-sizes-tasks-and-agents-can-resize.md` (the goal-batch rule)

## Decision

- Tasks that go in separate copies and start in one request share a batch (one copy, branch and pull request),
  whatever their goals or areas, when each ships with others (its rigor's playbook row has `ships: with_goal`,
  Light and Standard by default), none of its kinds has `ownCopy` (migration, dependency), it is in no landing
  group, and they land the same way.
- A dependency chain still shares one batch as before. It also takes unrelated tasks only when every task in it
  meets the rule above, so a chain holding a task that ships alone keeps to itself.
- Chains that land differently stay in separate batches, so sharing never refuses a start.
- A task started later still joins only its goal's open batch, as before. Your folder, local delivery and
  auto-start, which pulls one task at a time, are unchanged. There is no per-start switch: starting tasks one at a
  time gives one pull request each.
- The rule is the daemon's grouping, so it is the same on a Claude plan, Bedrock or an API key, and Codex.

## Why

The builder chose a plain Claude Code session over 10db for a focused change: they did not want fifteen tasks,
fifteen pull requests and hours of CI. Each merge costs a CI run and a self-update, and a batch of seven tasks on
one branch went from restart to merge in about 45 minutes. Goals are rarely set on the tasks a builder ticks
together, so grouping by goal missed most of them.

The costs: one slow, failed or held task delays the shared pull request (the leave-out rules still apply), tasks
that share an area run one after another, more lanes share a worktree, and a refused cut refuses the whole group.

Turned down: linking by shared area (the batch picker already leaves colliding areas out), and linking task by task
inside a chain (it would pull unrelated tasks into the pull request of a task that ships alone).
