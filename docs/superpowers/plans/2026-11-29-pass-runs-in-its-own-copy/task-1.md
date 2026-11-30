# Task 1: close or discard the builder's open test passes

Read the index's Brief and Global Constraints first. Size: Small (operations; no code). Runs first, before the
integration branch is cut. The builder authorised it in the approved brief: there is no hand-over of open passes.

**What to do.**

1. List every live pass in the builder's installed 10db: `GET /passes?live=true` through the daemon the
   `10db-task` skill's `tendb.mjs` reaches (its connection). For each: project, pages (by label), state, whether
   it has committed pages, and its pull request.
2. For each `OPEN` pass: Discard (`POST /passes/:passId/abandon`). Discard deletes only unsigned pages' work;
   committed pages stay on the pass branch and an open pull request stays open (`PassAbandonedDto`).
3. A `CLOSING` pass: let it finish if it is moving; one stopped on a notice is discarded as above.
4. A `CLOSED` pass that has not settled: if Your folder is still on its branch, answer its Move card (Move
   `<branch>` to `origin/<base>`) so the folder is back on the builder's branch before the Move card and realign
   are removed; the built card refuses over uncommitted files and names them, and such a refusal goes to the
   coordinator. Then it is left as it is: it holds no page, and task 10's settle reads a pass with no copy.
5. If the route refuses the skill's credential (a screen token), stop and report to the coordinator, who asks
   the builder to press Discard Pass in each project's Workbench. Never read the app's UI token from disk.

**Record** in the integration branch's first commit body and in the pull request: each pass discarded (project,
pages, what stayed committed, its pull request URL if any), and any left alone with why.

Task 14 repeats this check just before the pull request is marked ready.

**Tests:** none. **Spec:** Brief ("Calls"), `decisions/2026-11-29-a-pass-runs-in-its-own-copy.md` (no hand-over).

**Done when** `GET /passes?live=true` lists no `OPEN`, `CLOSING` or `ABANDONING` pass, and no project's
checkout is left on a pass's branch.
