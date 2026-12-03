# The run list keeps one finished run per listed task, and none for a removed one

- **Date:** 2026-12-03

## Decision

`windowRunIds` (`apps/daemon/src/daemon/list-window.ts`) sends, by default:

- every run that is not finished, whoever its task is;
- the latest run of each task the task window lists (`windowTaskIds`), whether the task is open, done and
  waiting on a pull request, or done with its pull request closed unmerged;
- of the listed tasks, every run of the ones the request names or of its goal's.

A finished run of a removed task, or of a task the window leaves out, is not sent. The run list therefore grows
with the task list (one finished run per listed task), and the task list's own window is what bounds it. No
separate cap on closed tasks' runs is added.

## Why

- A task whose pull request closed unmerged reads as Blocked on the Board: it is work for the builder, so its
  row and its latest run stay listed until it is retried or removed. A cap on runs would show a Blocked task
  with no run, and a cap on the tasks would hide work that needs the builder.
- A removed task's runs are in no list and Factory hides its finished ones, so nothing reads them; the drawer
  reaches earlier runs of a listed task by `taskIds`, and all of history is one request away.
- Earlier text of the code and the task that raised this described every run of an unsettled task as kept.
  That was true before the run list was narrowed; it no longer is, and the test in `list-window.test.ts` pins
  the narrower reading (an open task's earlier failed run and a removed task's runs are not sent).
- Not measured against the 100 KB target here: the builder's database lies outside a lane's sandbox. The
  measurement belongs to a run on the builder's Mac.
