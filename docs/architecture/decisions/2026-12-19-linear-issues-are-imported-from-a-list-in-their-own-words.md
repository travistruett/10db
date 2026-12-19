# Linear issues are imported from a list, in their own words

- **Date:** 2026-12-19
- **Amends:** [A project's Linear key is its whole Linear connection](2026-12-19-a-projects-linear-key-is-its-whole-linear-connection.md), where it says importing opens a Plan session and never uses the key

## Decision

With a saved Linear key, the Board's New Task menu imports Linear issues from a list the daemon reads itself. With only
an MCP sign-in, importing stays the chat (a Plan session whose agent reads Linear through the account's sign-in).

- **The key reads, the daemon writes.** The daemon lists the open issues (triage, backlog, unstarted, started) of the
  teams the key sees, newest first, up to 2,000, and reads the chosen ones again by id when importing. The key goes
  only to Linear's host, is never logged or stored, and never falls back to the account's sign-in: an unusable key
  refuses the list and the import and says to replace it. Nothing is written to Linear.
- **An issue's own words.** No agent rewrites an issue. The title (cut to 80 characters, the whole title then opens the
  description), the description (Linear's tags written as plain links, cleaned and cut at 12,000 characters with a closing line naming the issue), and the link come from the issue. Criteria come
  from a section headed Done when, Acceptance criteria or Definition of done (a heading, or a bold label at the start of a
  line, with or without a dash or colon; it runs to the next heading or bold label at a line start). A bold label with
  its sentence takes its own paragraph. Under a heading the first block is read: a list ends at the first blank line
  (a loose list continues), nested items fold into their parent, fenced code is skipped, and prose that is followed by
  more prose, a list or a table is not read with confidence, so the form asks. A criterion that only names a process
  ("Tests pass") counts as none. The why comes from End-user value, Why or
  Problem, its first sentence. An issue with neither gives none: nothing is invented. An issue with no criteria is not
  imported unless the builder gives them.
- **One transaction.** Every task of an import is written in one transaction, in blocker order; a blocker that is
  in the import or already an open task here becomes a dependency, and an edge that would close a cycle is left out
  and named. An issue a live task already holds is skipped, also when two imports race (the write re-checks
  inside the transaction, and `tasks_external_idx` backs it). Areas are chosen as for any other new task: the
  judge's pick, five at a time for 20 seconds in all, else what a task made with no areas gets (with no judge, the
  fallback `chooseTaskAreas` gives). An issue that cannot become a task (its link or a field is over its limit) is
  skipped with its own reason and never fails the others. A blocker that is not a task here is named in the result;
  Auto-start already holds a linked task on its issue's open blockers in Linear.
- **Nothing starts by itself.** Auto-start takes tasks that are Ready and in no human column. The Board's Backlog
  is a status derived from unfinished dependencies, so it holds nothing back. An import therefore parks its tasks in
  the project's Icebox column, which Auto-start and Start leave until the builder moves them; a project with no
  column gets an Icebox made for it. Importing onto the board is the builder's choice, and Auto-start may start them.
- **Undo** removes the imported tasks that never started, in one write, and names those that stayed: a task that
  started, or that a task outside the undo waits on.
- **Plan With These** reads the chosen issues with the key and opens the Plan session with their text as data, so the
  session needs no Linear tools.
- **Provider parity.** The list depends on the key, not the account: the same on a Claude plan, Bedrock, an API key
  and Codex. The chat works on each as before.
- **The query.** A page asks for 100 issues with state, assignee, project, milestone, parent, labels (10), open
  sub-issues (10) and blocking relations (5). By Linear's formula (a scalar 0.1, an object 1, a connection its children
  times `first`) that is 52.6 an issue and 5,263 a page, under the limit of 10,000 for one query. 2,000 issues are 20
  pages and about 105,000 of the 3,000,000 points an API key has an hour.

## Why

Reading one issue at a time through a chat took minutes and rewrote the issue. The builder's issues already say when
they are done, so reading them whole is faster, cheaper and more faithful. A bulk import that could fill the Board
or start work was the risk, so it parks by default and the key's rules stay exactly as decided.
