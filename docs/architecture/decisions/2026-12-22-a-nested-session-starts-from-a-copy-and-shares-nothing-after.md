# A nested session starts from a copy of its parent's conversation and shares nothing after

- **Date:** 2026-12-22

## Decision

The builder can nest a session in another, up to three levels. When one is made they choose what it knows: this
conversation, or nothing. Sending with ⌥⏎ makes one that knows the conversation.

- **What it knows is a snapshot.** It has what was said in its parent up to the moment it split off, and in the
  sessions its parent was itself nested to know, each up to its own split. Nothing said later goes either way: no
  live feed, no summary sent up, and no tool to read the other.
- **The snapshot is a copy of the agent's own session where there can be one**: the same account and harness, a parent
  session on record, and no more pictures than the model takes. Claude Code copies with `forkSession`, Codex with
  `thread/fork`; the parent's own session is not written to, also in the middle of a turn. Otherwise, or when the copy
  can't start, the session starts from the text digest that every account change already uses. So every kind of
  account can nest, and a parent on one provider can have a nested session on another.
- **It is told whose work is whose.** A copy taken in the middle of a turn ends in calls with no answer, so its first
  message says that the parent is still working on them, where the parent's changes are, and to do only what the builder
  asks of it.
- **Permission is not passed down.** Full access, answers the builder gave to a permission question, where the parent
  works, and its plan stay with the parent. The nested session asks where its own first change happens. Files the
  builder gave the parent are copied, so archiving the parent takes nothing away.
- **The parent is a place in the list, not an owner.** Closing or archiving it leaves its nested sessions running, each
  under its nearest open ancestor or on its own.

## Why

The builder peels work off a conversation so that it has the background without explaining it again, and without the
aside filling up the conversation it came from. That takes the parent's words once, at the start. A live feed would
spend tokens in both sessions on every turn, and would change what an agent knows in the middle of its work.

A copy is taken before a digest because it keeps the files read and the tool results that a digest drops. What each
costs has not been measured.

A check on real Claude Code showed why the note is needed: a copy taken in the middle of a turn read the unanswered
call as the builder stopping it. With the note, one nested while its parent ran a command answered from what it knew,
changed nothing, and said the unfinished work was the parent's.

Turned down: passing Full access or remembered answers down (the builder gave them for one piece of work, and the
nested session's is another); putting the nested session in the parent's worktree (two writers in one folder); and
reporting back into the parent by itself, which is a separate choice to make once nesting is in use.
