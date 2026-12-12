# Sign-off names a Workbench page after what changed

- **Date:** 2026-12-11
- **Amends:** `2026-11-09-sign-off-lands-one-commit-after-the-session-ends.md`

## Decision

When a page signs off, a small model call on the project's own account (the Efficient tier at low effort, on
every harness) reads what the builder asked, the agent's replies, the files and the patch, and answers a
headline of at most 80 characters and a short body.

- The headline is the page commit's subject and the task's title. The body is the commit's body, which never
  lists the agent's replies.
- 10db renames a task that has the pass's own "<Page>: UI work", or the title its last sign-off wrote (the
  `title` on `pass.page_signed_off`), so a page signed off again is named after its newest change. Any other
  title is the builder's: it stays the title and the commit's subject.
- The call never holds up a sign-off for long. An account with no usage, an error, a reply with no headline or
  45 seconds without an answer all give no description: the sign-off lands, the title stays and the commit has
  only its trailers.

## Why

The builder saw "UI Workbench: UI work" in Done and could not tell what it was, and the sign-off commit's body
was a list of the agent's chat replies.

A task has one name, its title (`2026-11-22-a-task-has-one-name-its-title.md`), so 10db writes the title rather
than a separate headline. No column says who wrote a title, and the sign-off's event can, with no migration. A
commit trailer was turned down: a sign-off that lands only shared changes has no page commit, and a follow-on
pass's branch need not hold the earlier one.

The description is asked before the commit is made, since the commit is titled with it. The cost is that the
project's delivery queue waits for the answer.
