# Pages are read from a framework's file routes by rule, one page for each screen

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-10-29-propose-areas-from-the-repository.md` (how a framework app is split, and what
  may merge) and `decisions/2026-11-10-the-workbench-setup-rebuilds-the-areas-for-one-apply.md` (which screens are
  pages, and what a rebuild keeps)

## Decision

Rules, not a model, find a project's pages and their routes, when it is added and when the builder asks again
(Find Pages on the Workbench start page, reviewed before Apply).

- A folder of screens is passed through to its screens: a route group, a `[x]` folder, or a folder with no page at
  its own path, with a static screen somewhere below. `app/` with a page file beside a `next.config.*` is a route
  folder even with no route group.
- A page is never merged with anything, by commit history or by the naming model.
- A page whose address needs a value, or has no single one, has no route and says why. A route the builder set
  stays through a rebuild.
- A kept page with no route that turns out to hold other pages is kept as shared code with the same globs, so the
  tasks that name it hold the same files.

## Why

An app router kept its product screens under `(product)/app/`, and the split stopped at the route group: one page,
"App", with no route, for every screen in the product. The framework's routing is fixed and written in the paths,
so a rule reads it exactly, costs nothing and behaves the same on every kind of account.

Turned down for now: a model reading the routing, for stacks the rules miss. Areas decide which files a task
claims, so a wrong answer is a wrong claim; the rules come first, and a model's reading would need the same checks
the naming answer gets.
