# A session asks to read a folder outside its copy through `request_read`

- **Date:** 2026-11-30
- **Amended by:** `decisions/2026-12-24-the-inbox-holds-only-what-is-the-builders-to-decide.md`, how long the card stays

## Decision

A sandboxed lane or chat that needs a folder outside its copy names it with 10db's MCP tool `request_read`
(`path`, `why`). 10db judges the path as a Read tool's tree read (`readAccess` with `tree`) and:

- refuses with no card a protected path, a folder that holds one, a secret, a path in the worktrees folder
  outside the session's copy, a relative path, a glob, a missing path and one the sandbox profile can't name;
- answers at once, with no card, a path already in the copy or readable, or one a stored project Read rule
  already covers ("a later session reads it");
- otherwise raises one permission card, `Allow reading <real path>?`, with the Claude Read card's detail
  (`toolName: Read`, `summary: <real path>`), folded per folder across the project's lanes, and answers the
  session at once: don't wait, carry on, say in the handoff what it held up.

The card offers Allow for project and Deny, with no Allow once or Allow for this task: a running sandbox can't
be widened, so a grant reaches only later sessions. Allow for project stores the same project Read rule a Claude
Read card's Allow for project stores (`applyPermissionChoice` → `storableRule`), which `project-access.ts` adds to
every later sandbox's read list, Claude's and Codex's.

The tool is offered on every provider, in read-only steps too; only the Codex brief names it, after the
`Operation not permitted` line. Claude's Read tool and its broker card are unchanged.

## Why

A Codex session reads with shell commands inside the kernel sandbox, and a refused read raises no card, so
a ChatGPT/Codex project had no way to earn a Read rule: the only source of one was a Claude Read card. Parsing
refused shell output was turned down: which path a failing command wanted is a guess, and a guess on a
permission card is worse than none. A declared request names the path the session means.

Nothing waits on the card because a task that stops to wait on the builder is a bug, and the session couldn't
use the answer anyway. The card outlives the session and is not withdrawn when it ends, so an unattended run
leaves the one card. Offering the tool on every provider keeps parity, and costs Claude nothing: its Read tool
still raises the card it always did.
