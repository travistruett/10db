# A pass with nowhere to merge lands into Your folder as a local copy does, by fast-forward only

- **Date:** 2026-11-29
- **Supersedes:** `decisions/2026-11-09-a-close-fast-forwards-the-folders-branch.md` (D8)

## Decision

Spec: `~/Agents/notes/10db/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §6.3, §6.4.

- On a pull request project the close moves nothing in Your folder; the pass ends when its pull request merges.
- Where nothing can merge (local delivery, or no GitHub remote), Merge to `<base>`:
  - step 3 merges `T = refs/heads/<base>` into the pass branch in the copy when the tip lacks it, before the
    take-outs; a conflict reopens the pass with a red notice and Ask Agent to Fix (a signed-off page takes it as a
    reopened run);
  - step 5 gates in the copy, bound to the tip `C`;
  - step 7 is one re-enterable landing whose state is on the pass (`land_step`, `land_base`, `land_candidate`,
    `land_attempt`, the wait), since a close step is never recorded below the last: `Git.promoteFastForward` on
    Your folder with `T` and `C`, its outcomes as the local copy landing's table
    (`~/Agents/notes/10db/specs/2026-11-24-10db-local-copy-landing-design.md` §5 step 4), a moved base merged and
    gated again inside step 7, each wait a header notice with Continue Close and no command in its words.
- Step 7 runs in the project's ship queue with local copies' landings; a wait ends the job.
- At recovery during `promoting`, `Git.classifyFolder` reads Your folder with the stored `T` and `C` first.
- Abandon is refused only while `land_step` is `promoting`.

## Why

D8 fast-forwarded the branch Your folder came from because the folder sat on the pass's branch. It no longer
does. Ampsio commits straight to `build`, so a pass there must still land, and the local copy landing already
moves a checked-out base safely: bound to `T` and `C`, never merging in Your folder, refusing over the builder's
edits and naming them. Its loop needs its own state because the close's steps only move forward. D8's
`pass-branch-moved` notice handed the builder a merge command, which 10db no longer does.
