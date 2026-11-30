# Task 12: the Workbench (progress card, failure and Try Again, Open in Editor, the folder lines gone); e2e

Read the index's Brief and Global Constraints first. Size: Feature. Track C, after tasks 3, 7 and 11. About 450
lines. Read `apps/desktop/src/views/workbench/AGENTS.md` first.

**Files.** `apps/desktop/src/views/workbench/`: `workbench-view.tsx`, `start-pass.tsx`, `start-lines.tsx`, a new
`copy-progress.tsx`, `pass-header.tsx` and the pass menu (Open in Editor), `header-notices.tsx` (words),
`closed-pass-line.tsx` (the Move line goes); `daemon/pass-queries.ts` (retry, open in editor);
`apps/desktop/e2e/workbench.spec.ts`; `views/workbench/AGENTS.md`.

**Calls:** `PassDto.copy`, `POST /passes/:passId/copy/retry`, `POST /passes/:passId/open-in-editor`,
`PassViewDto`'s address for Open in Browser and Copy Link.

**What to build** (spec §8):

- A live pass whose copy has never been `ready` shows the start page with the progress card in place of the
  lists (once `ready`, the workspace stays, whatever the app does): one
  line per state reached ("Making the pass's copy…", "Installing packages…", "Setting up copies for <project>…",
  "Starting <project>'s app…", "Putting back saved work…"), the current one with its elapsed time once past 2 s, and Discard. `ready` opens
  the workspace with no reload.
- `needs_localhost` (spec §7.1): the card shows the one line "<Project>'s app needs to listen on this Mac's
  localhost to show its pages, and Allow Localhost is off for <project>.", the primary **Turn On Allow Localhost
  and Start** (`PATCH /projects/:id` with `sandboxLoopback: true`, then `POST /passes/:passId/copy/retry`; a
  refusal's words in the card) and **Cancel** (Discard). No link to Settings.
- `failed`: "10db couldn't start <project>'s app in a copy." (or the cut's sentence), the `tried` lines, Show
  More for `tail` (plain pre-wrap text), Try Again and Discard. No command anywhere.
- The pass menu gains Open in Editor; its failure shows the route's words in the menu's alert.
- Removed: the changed-files lines per page, the ahead-of-base ask, Stop the Turn and Open, Open When It Ends,
  `PendingOpenLine`, the closed pass's Move line. Kept: Docker off, no changed-files check, no app address only
  when the copy found no app.
- The preview notices read without a command (spec §5.4).

**Tests.** Extend `e2e/workbench.spec.ts`'s first test (no new spec file): its fixture repository gains a
`package.json` whose `dev` script is a small Node server that listens on `PORT` and serves each page route.
Start Pass shows the progress card, then the workspace; Open in Browser's link has the copy's port, not the
project's app address; Open in Editor posts the route and the test checks the answer: 204, or a 502 whose words, shown in the menu's
alert, name Settings › Sessions (CI's Linux image has no `open`; a Mac may open an editor). No fake opener is
added. Then a second project
in the same test whose `dev` script exits 1 (and whose Allow localhost starts off, so the ask shows first and
Turn On Allow Localhost and Start goes on): the start page shows the failure sentence and Try Again, which
runs again (the card returns). `Value: protects=a pass opens through its copy and says why when it can't;
fails_when=the workspace opens before the app, a failure shows a command or Try Again does nothing;
why_new=user-visible feature extends a core e2e flow; no_claim=real frameworks`.

Show the builder screenshots of the progress card, the failure and the header menu (`screens` skill) before
the review.

**Spec:** §8.

**Done when** the e2e is green after red, axe passes on the new states in the test's scans, and the screenshots
are shown.
