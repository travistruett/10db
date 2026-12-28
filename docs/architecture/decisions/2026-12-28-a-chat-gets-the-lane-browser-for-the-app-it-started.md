# A chat gets the lane browser, for the app it started on localhost

- **Date:** 2026-12-28

## Decision

A Sessions chat has the lane's five `browser_*` tools, on the same pinned Chromium, proxy and driver
(`apps/daemon/src/lane-browser`), on every account kind. Each picture is kept as a file of the chat's
conversation and shows in its thread.

- **A contained chat** reaches what a lane would: a server its own commands started, with the project's Allow
  localhost switch on, or a Compose stack from its copy or temp dir.
- **A Full access chat** reaches any server on this Mac's loopback, whoever started it, never 10db's own port
  or a browser's proxy. Its browser takes no uploads: there is no file-read context to hold an upload to, and
  the chat's shell can do it. Opening a page and acting on one go to its judge (Claude's own mode, or 10db's
  judge on Codex), as the same request from its shell would.
- Nothing off this Mac is reachable for either.
- Without a browser to lend, or when a picture can't be taken, each tool answers one sentence saying why.
- The browser closes when the chat's session ends, before its sandbox goes.
- A chat signs in through the app's own pages: the project's saved dev login and a builder's signed-in app
  stay with QA steps.

## Why

A session on its own branch could run the branch's app and then had no way to see it: no other browser starts
inside the sandbox, and running one outside it is refused for a branch chat. Lanes already had the pinned
Chromium (`decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md`), so the chat
takes the same route rather than a second one.

A contained chat keeps the lane's ownership rule, since its browser would otherwise reach servers its own
commands can't. A Full access chat's shell already reaches every one of them, so holding its browser to the
processes it started would restrict what Claude Code does not, and 10db tracks no processes for it
(`decisions/2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`).

The pictures are conversation files, not task screens: a chat has no task.

## Limits

- A Full access chat on a model without auto mode asks the builder before it opens or acts on a page, as it
  does for any tool.
- 10db's judge reads `browser_act`'s ref and action, not the page they act on.
- A contained chat's commands stop when its turn ends, so the app is started and pictured in one turn. A Full
  access chat's server keeps running and holds the folder until it exits, so the chat is told to stop it.
- A Claude chat on a model without auto mode refuses background commands, as before, so it may not be able to
  keep a server running while it pictures it. A Codex chat keeps a running command without `&`.
