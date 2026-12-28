# The guard lets data scripts and git reads run

- **Date:** 2026-12-28
- **Amends:** `decisions/2026-10-28-broker-unread-arguments.md`, for an assignment that holds a `<` or `>`

## Decision

The guard refuses a command when a redirection may hide what it runs, and refuses git but for an allowlist.
Three harmless shapes no longer meet those refusals, in a chat and in a lane, on every provider: both kinds of
session are judged by the same code (`apps/daemon/src/guard/`).

- **An assignment before the command.** A `<` or `>` that is quoted, escaped or inside a substitution is part of
  the value, so `F=$(ls src 2>/dev/null | head -1)` runs. The substitution is still judged as a command of its
  own, and so is the command after the assignment. An unquoted one (`F=a>b git push`), and any behind a wrapper
  (`env $(echo A=1 2>/dev/null) git push`), is refused as before: behind a wrapper a substitution is an argument
  that may expand to nothing and leave the next word as the command.
- **A here-document read as data.** In a body that `python3`, `node`, `cat` or another data reader takes, a
  quoted `<` or `>` is text. A line where an unquoted one could hide a command (`if n<3:`, `def f() -> int:`) is
  judged by what it could hide, and refused only if that would be. The relaxation is off after a `cd` in the body,
  past the nesting depth the guard follows, and when the output is forwarded to another command. A body a shell reads is
  judged as before.
- **Git that only reads.** The allowlist gains verbs that have no writing form, and the listing forms of verbs that
  do: `stash list` and `show`, `worktree list`, `reflog show`, `remote -v` and `get-url`, `tag -l`, and
  `symbolic-ref` with one name. `git config` runs when it reads one key by its literal name. Every other form,
  and any flag the rules do not name, stays a write (`apps/daemon/src/guard/git-rules.ts`).

**`git config` that could print a credential stays refused**, in its own words and not as a write: `--list`,
`--get-regexp`, `--get-urlmatch`, and a key whose name suggests one (`http.<url>.extraheader`, `credential.*`, a
token, password, secret or cookie).

The guard reads a here-document as shell, not as Python: a git call inside a script's string
(`subprocess.run(["git", "push"])`) is not seen by it. The sandbox's denied writes on git state refuse that one.

## Why

One chat was refused a `python3 - <<'E'` script, a `$(ls … 2>/dev/null | head -1)` assignment, `git check-ignore`
and `git config --global --get init.templateDir`. None changes anything, and Claude Code runs them all. Each
refusal came from the guard's parse, not from a hard limit.

Turned down:

- Not reading a data here-document at all. A `git push` on a line of its own in one would then pass, which the
  guard refuses today.
- Dropping every word that holds a `<` or `>` when looking for what it hides. A quoted word may be the script
  itself, as in `env >x sh -c 'git push >y'`.
- Relaxing chats only. The rules are shared, and none of the three shapes is less harmless in a lane.
- Allowing `git config --list`. It prints settings nobody named, a stored token among them.

Some reads stay refused because the guard cannot tell a redirection from a quoted `'>x'` there, which git would
take as a value or a name to write: `git config user.name 2>/dev/null`, `git tag 2>/dev/null` and
`git branch 2>/dev/null`. With `--get`, the first one runs.
