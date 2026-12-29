# A session writes git in a throwaway repository in its temp folder

- **Date:** 2026-12-29

## Decision

A lane, a pass or a sandboxed chat may run a typed git write (`init`, `clone`, `add`, `commit`, `push` and
the like) when the command itself names a folder inside the session's temp folder, by `git -C`, by the path
`init` or `clone` writes, or by a `cd` in the same `&&` chain (`guard/throwaway-git.ts`). Every path the call
names stays in that folder, it reaches no other machine, and it sets only settings that run nothing. The
judge's "10db Commits And Pushes" limit and the lane brief except such a repository too.

Every other git write stays refused, a plain `git commit` among them. A command outside the sandbox gets no
allowance. The project's git folder stays closed by the sandbox, as before.

## Why

Most git-based test suites make throwaway repositories, and a session that can't do the same by hand can't
tell a real failure from the sandbox's. The rule refused these by the command's text alone, wherever the
repository was.

Asking for the folder on each command, not trusting where an earlier call left the shell, gives the same
answer to the hook, a pass's card and a chat. It costs the agent a `-C`, and the refusal says so.

Turned down: allowing any git write whose working directory is in the temp folder (the broker doesn't know
that directory, so a pass would offer the commit to run in the checkout), and opening git writes to the judge
everywhere (a slip would reach the checkout's card or skip).
