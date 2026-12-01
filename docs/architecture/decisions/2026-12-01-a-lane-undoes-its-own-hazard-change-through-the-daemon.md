# A lane undoes its own hazard change through the daemon

- **Date:** 2026-12-01

## Decision

A lane puts a hazard file back as last committed with the 10db MCP tool `restore_committed { opId, paths }`,
with no claim. The daemon writes the content of the lane branch's tip on a Commit Directly run, else HEAD, into
the lane's own checkout through `Git.restoreFiles`, and removes a file that commit lacks. It does only what it
can tell undoes the run's own change, and refuses, in its result, each file that is in no hazard, was dirty
when the task started or was handed with a claim, has a hazard another workstream in the same checkout holds,
is a secret, or is unchanged or ignored. A read-only step and a Workbench pass page are refused.

The guard's hazard deny (outside a pass), its `git restore` and `git checkout` deny, and the migrations base's
refusal for uncommitted files in its way name the tool. Writing new content to a hazard path still needs the
claim: the tool writes only blobs of the resolved commit, and the commit tool still refuses an unclaimed
hazard path.

## Why

The attachments run (`tsk_01a22e8a`) generated a migration early, which wrote an entry into the migrations
journal. Edit was refused because the journal is in the migrations hazard it didn't hold, `git restore` was
refused as git that writes, and 10db held the migrations hazard back until the journal matched HEAD so it
could bring the base in. Every way out needed the thing it unblocked, and the run failed.

A guard allowance for `git restore -- <path>` or `git checkout HEAD -- <path>` was turned down:

- Claude and Codex lanes share the 10db MCP server, so one tool serves both providers alike; a shell
  allowance would need matching rules in both guards.
- The guard does not judge which paths a shell command writes. An allowance would need new parsing of git's
  pathspecs, and `--source=<rev>`, `checkout <branch> -- <path>`, pathspec magic and `--pathspec-from-file`
  each write content that is not the run's committed state.
- The daemon can read the task's start-dirt record and the claims, and refuse a file that is not the run's.

A pass page keeps its work at its page's ref, not on the pass branch, so HEAD is not what it last committed;
pass pages are refused until the tool reads that ref.

The checks cover dirt when the task started, edits handed with a claim, and an active hazard holder in the
same checkout. They do not cover a change a writer holding no claim made in a shared checkout after the task
started: another lane's stray shell write, or the builder's hand edit in Your folder. A lane can already do the
same with `rm` or a shell redirect, so the tool adds no new reach.
