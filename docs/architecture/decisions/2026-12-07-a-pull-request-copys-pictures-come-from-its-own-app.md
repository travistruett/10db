# A pull-request copy's pictures come from its own app, and its teardown waits for them

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-11-25-a-copys-pictures-come-from-its-own-app.md`,
  `decisions/2026-12-06-a-pull-request-batchs-worktree-is-a-separate-copy.md`

## Decision

In a project with an app start command that its copies run (`copyStartCommand`), a task in a pull-request copy takes pictures as a task in a local copy
does: its after once its workstream is done, its story rehearsals and replays, `check_design`'s shots and Open
Preview all use the copy's own app. This is the daemon's work, the same on a Claude plan, through Bedrock or an
API key, and on a ChatGPT/Codex plan.

- **Never the shared app.** When the command fails or prints no usable address, or the copy is held for teardown
  or gone, there is no picture. Only a local copy's after still falls back to the shared app once it lands.
- **Befores stay on the shared app**, as for every copy.
- **No copy, no change.** A project with no Teardown Command has no pull-request copy
  (`decisions/2026-12-06-a-pull-request-copy-needs-a-teardown-command.md`), and one whose copies run no app of their own takes
  no pictures of a pull-request copy's task.
- **Teardown waits.** Before a copy's pinned teardown, retirement holds the copy's captures (`Pictures.holdCopy`).
  A SHIPPED batch waits for its tasks' pictures, retries and an Open Preview under way, for at most 6 minutes; a
  CLOSED or ABANDONED one does not. What is left is then dropped, and nothing starts the app again until the
  worktree is retired. Anything new that can start a copy's app joins what the hold waits for (`copyAppWanted`)
  and checks `heldForTeardown`.
- **Landing stays a local copy's.** Landing, late befores, SHIPPED afters and the rehearsal refusal still route on
  the local journal (`taskInLocalCopy`); who is pictured is `taskInPicturedCopy`.
- **10db kills no process for this.** The command's own process group ends with the command, so an app still up is
  a detached stack, and the pinned Teardown Command stops it.

Known limits: after a daemon restart, a copy that recovery retires may get no after; a pull-request task gets no
late before.

## Why

A pull request has not merged when its pictures are taken, so the shared app does not run the task's change: a
picture from it shows the old page as the new one. No picture is better than that one. The copy is torn down as
soon as the pull request opens, which is when the after is still being taken, so without a hold the teardown would
drop the databases under a loading page, or a late capture would start the app again with nothing left to stop it.

Taking the pictures before the pull request opens was turned down: it would hold every pull request behind a
browser. Keeping the copy until the merge was turned down: its databases and stack would pile up for as long as
pull requests stay open. The cost of waiting is that the project's ship queue can be held for those 6 minutes, and
files the app writes can keep the worktree.
