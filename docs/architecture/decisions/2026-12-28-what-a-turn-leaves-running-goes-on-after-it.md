# What a turn leaves running goes on after it

- **Date:** 2026-12-28
- **Amends:** `decisions/2026-11-15-a-chat-writes-under-the-folder-hold-and-10dbs-writers-keep-it-alone.md` (background
  jobs stop at release), `decisions/2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`
  (a Full access turn keeps the folder until its commands end)

## Decision

- **The subagents and commands an agent reports run to their own end**, as in Claude Code, wherever the chat works
  and whatever its access. What it doesn't report (a command detached with `&` or `nohup` in a sandboxed session) is
  still stopped, once the reported work is over.
- **They keep what the turn had, for as long as they need it:**

  | Left running | Sandboxed, in the builder's checkout                  | Sandboxed, on its branch     | Full access                                   |
  | ------------ | ----------------------------------------------------- | ---------------------------- | --------------------------------------------- |
  | A subagent   | keeps the folder; the session stays open              | works on; session stays open | keeps the folder; the session stays open      |
  | Commands     | keep the folder; the session closes at its usual time | go on, for up to two hours   | go on without the folder, for up to two hours |

  A session kept open counts toward the warm cap and is never the one closed for it.

- **A turn the agent begins by itself is a turn.** Claude Code answers the end of background work with one. It takes
  the folder as any turn does and shows as running. Where something else has the folder, the agent goes on and each
  call that needs the folder is refused with who has it, until it is free and the turn takes it.
- **Such a turn never ends the builder's.** Claude Code runs one, often empty, ahead of the first message of a session
  resumed with unfinished work.
- **Provider parity.** Claude on every kind of account runs subagents and commands this way. Codex reports commands
  only and takes no turn when one ends, so its chat says nothing of it until the builder's next message.

## Why

A Full access session was closed thirty seconds after its turn, over a subagent in the middle of a merge. The
builder's next message was then refused every call: Claude Code first reported the stopped subagent in a turn of its
own, and 10db took that turn's end for the end of the builder's. The hold protects 10db's own writers, and a hold kept
longer does that as well as a job stopped early.

Turned down:

- **A longer deadline.** Any number cuts off some subagent, and a subagent ends by itself.
- **Commands that keep the folder with no limit.** A dev server never ends, so a forgotten one would keep 10db's own
  work out of the checkout for good.
- **Commands in the sandbox that go on without the folder.** A task's commit there would take what they write as its
  own. With Full access that is accepted already for anything started in a terminal.
