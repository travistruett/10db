# An after follows the change to any page area, and falls back to the ones the task names

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`

## Decision

An After of a task outside a pass is taken of:

- every page area of the project that a file the task's run changed falls in, whether or not the task names that
  area, the ones it names first;
- when no changed file falls in a page area and the run changed a file a page could show (anything but tests,
  end-to-end specs, Markdown and `.github`), the page areas the task names, in the order it names them, at most
  four;
- the routes its agent reported with `report_pages`, added to either.

One after takes at most eight routes; the reported ones are kept first, then the page areas in the order above.

A run that changed no file, or whose files git could not list, takes only the reported routes. Every task outside a
pass, in Your folder or a pictured copy, of a project with a routed page area is asked for its after when it is
done, and the capture decides once it has read the changed files. A task that names no page gets the pictures rule
in its brief too, so it can name the page a change in shared code shows. Befores are unchanged: taken at launch, of
the page areas the task names. This is the daemon's work, the same on a Claude plan, through Bedrock or an API key,
and on a ChatGPT/Codex plan.

## Why

The first rule took an after only of a page area the task named and a changed file fell in. On the builder's Mac
that left almost every task without one: in five days of logs, one after was kept, and every other After capture
that ran ended with "no file the task changed is in a page area, and it reported no page". Two shapes of ordinary
work fall through it:

- A task names `/accounts`, gets its before there, and changes a component under the frontend's shared `src/` and
  the API the page reads. No changed file is under the page's own folder, so no after, and the before is wasted.
- A task names only shared or backend areas and edits a page's own file. It names no page, so no after is asked.

The verdict already names a page that looks the same in one line, so a fallback picture of an unchanged page costs
a line, not a wrong post. Both caps are there because a broad task can name every page and a codemod can touch every one, and a copy's app
must answer for each route before its teardown, which waits six minutes at most. Reported routes add to the
fallback instead of replacing it: a QA step reports the page it drove (`/accounts/17`), which is not the page the
before showed (`/accounts`).

Mapping shared files to routes by the import graph was turned down: it is per-framework work. A project can still
add a shared file's glob to a page area, and an agent can report the route.
