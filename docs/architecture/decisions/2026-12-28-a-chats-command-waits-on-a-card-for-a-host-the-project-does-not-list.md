# A chat's command waits on a card for a host the project does not list

- **Date:** 2026-12-28
- **Amends:** `decisions/2026-10-31-lanes-run-in-auto-mode-inside-the-sandbox.md`, for a sandboxed chat: it refused
  every command that brings its own host list, and let the proxy refuse a new host with no card. Lanes keep both.

## Decision

When a sandboxed Claude chat runs a command whose `allowed_domains` names a host the project does not list, the
builder gets a card with the host and the command, and the command waits on it.

- **The hook asks; it never allows.** A list of only listed hosts is judged as if it were not there, so auto mode's
  classifier or 10db's judge still reads the command. A settled allow would let
  `allowed_domains: ["github.com"]` skip them.
- **One card per host, one at a time, asked for each command.** A yes to an earlier command is not a yes to this
  one, unless it was Allow for the project. After a yes to every host the command goes on as it came, so the yes covers
  the command too and the card shows it. A call the classifier handed to a person, a judge's limit and an endless
  loop keep their own card.
- **A connection waits too.** Outside auto mode Claude Code asks when the command connects
  (`SandboxNetworkAccess`). A chat's connection waits on the card, and connections to one host at once share it.
- **A no and no answer say so**: who said no to which host, or that the builder did not answer. The guard's own
  refusal, where no card can come, promises none.
- **Only where the builder is there to answer.** Lanes, passes, Radar's runs and reviewers keep the refusal at once.
  Outside the sandbox, in a chat too, the list is refused: a command there has no proxy to open.

By provider: Claude on a plan, an API key and Bedrock behave the same, on every judge. Codex has no list of hosts a
command brings, and its network request is declined, so a Codex chat has no host card: it names the host and asks the
builder to add it in Settings › Sandbox, which a new session reaches. Full access has no sandbox and no host list.

## Why

A chat that named `cdn.playwright.dev` was refused with the promise of a card "when the command reaches it". Run again
without the list, the proxy refused the connection and told the agent to list the host. No card could come: in auto
mode the network question goes to Claude Code's classifier and never reaches 10db (spike row d of the amended decision).
The hook's ask does reach it (row g), so the card is raised there.

Not proven by a test in CI: that Claude Code opens the sandbox to a command's list after a hook's ask and a yes. The
live case in `apps/daemon/test/chat-write.live.test.ts` checks it. A first run that does not name its host still fails
in the proxy with no card; the chat's prompt and the proxy's own message lead to the run that names it.

Turned down: letting the classifier decide a chat's list (it would open a host to the project's code with nobody asked),
and denying at once with a retry after the answer, as lanes do (the builder is watching, and the agent gives up or
goes round in the meantime).
