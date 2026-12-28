# Deliver through pull requests

A project's **Delivery** is Pull Request or Commit Directly. New Project starts on Pull Request, and offers only
Commit Directly when `gh` is missing or signed out, the folder has no GitHub remote or the repository has no
commits. You can change it later in Settings, General (10db refuses while the project has unfinished work). With
Commit Directly, finished work is committed to the branch the checkout has. With Pull Request, 10db:

1. cuts `10db/<title>-<id>` from `origin/<base branch>` (default `main`) when you start a task or a set of
   tasks, provided the checkout is clean, no task runs in the project, `origin` exists and
   [`gh`](https://cli.github.com) 2.40 or later is installed and signed in (`gh auth login`);
2. runs the batch's tasks on that branch, and adds tasks you start while it is open;
3. when every task is done or cancelled, runs the gate on the clean branch, pushes it and opens one pull
   request titled `<prefix>: <batch title>`, or `<type>(<scope>): <subject>` worked out from the work when the project sets no prefix. The push runs no hook or other code from the repository and
   has a 30-minute limit; a fetch or a `gh` call gets 2 minutes. Merging stays with you.

Every refusal (a dirty checkout, the wrong branch, no `origin`, `gh` missing or signed out, a failed gate, a
rejected push) is an inbox card that says what to fix; nothing is pushed. A failed task's card offers Retry, Ship
anyway, which ships the batch once the rest is done or cancelled with the failed task's commits still in the pull
request, and Ship without it, which first reverts the commits of every failed task of the batch in one commit
and ships the finished tasks; if the revert conflicts, nothing ships and a card names the files. A task's drawer on the
board shows its branch and pull request, why the batch wasn't shipped, and offers Retry (when the batch failed),
Ship anyway (when a task failed) and Abandon, which keeps the branch and cancels its unfinished tasks once
nothing on it is running. Once a pull request merges, 10db deletes the task's local branch; a pull request
closed without merging, or an abandoned task whose branch holds commits, gets a card offering to delete it. When several tasks share a branch, one line above the columns names it. 10db
never force-pushes, and agents can't push, merge or open pull requests themselves.
