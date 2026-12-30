# apps/desktop/src/views/onboarding

The checklist that works out a project's app (`WorkItOut`), read from `GET /projects/:id/onboarding`
(`daemon/onboarding-queries.ts`, refetched on `onboarding.changed`, and every 2 s while a run works so a row's time
moves). The daemon owns the run (`apps/daemon/src/onboarding/AGENTS.md`); this view only draws it and posts its
buttons.

- **One component, three places.** `WorkItOut`: the New Project modal after Create
  (`shell/new-project-modal.tsx`: closing it posts `background`; `onBackground` shows Continue), the Workbench start page inline (`work-it-out-line.tsx`
  is its line: Set Up the App, Review, Show App Setup; `?workItOut=true` opens it), and the top of Settings › App Preview.
- **Rows** (`rows.tsx`) are a Mantine `Accordion` (multiple, chevron right): each control has the step's mark, name and
  time, and under the name a one-line dimmed summary while the step is closed; the panel holds the detail (facts under
  Read the repository; a running step's live log in a box that scrolls, read from `…/log` every 2 s only while open). A running, fixing or failed step opens by
  itself, a done one stays closed, and what the builder opens or closes is kept by step so a refetch never resets it.
  A `fixing` row's setup-session steps (`repair-log.tsx`) are worded as the conversation words tools
  (`repair-words.ts` parses the daemon's `Tool: subject` lines with zod, paths inside the copy, repeats folded, the
  latest five and Show All; an unknown line stays as written).
- **Proof** (`proof.tsx`): the heading row has a green check, the heading and "Proved in 9 s"; under it the five
  worked-out lines as a bordered vertical table, beside the picture in a bordered 16:10 frame (a skeleton while it
  loads) with its caption ("Home page · copy amber-fox at 843f148"); then `10db.json`
  in full with what it is for and every other file the setup changed, because Commit puts all of it in the
  repository for good; then a footer that says how the commit lands (by the project's delivery) beside Commit, or, once
  committed, where it is beside Set Up Again and View Pull Request. Inline on the
  Workbench the card closes itself (`onHide`, the ✕ named Hide App Setup), so the start bar's line shows only while
  it is closed. **Failure** (`failure.tsx`): where it stopped in a few words
  (`stopped-at.ts`, which the start page's setup card shares), the full sentence dimmed, the masked tail, Set Up
  Again and Open as a Task (`POST …/onboarding/task`, then the Board with the task open). A step whose panel has nothing to show stays closed and has no chevron. **NoApp** (`no-app.tsx`): the sentence and a link to App Commands.
- **Never blocking.** Setup runs on when the checklist closes; a new project's Continue posts `background`. While
  it runs the sidebar's UI Workbench link shows a ring (`shell/app-status-mark.tsx`, from `GET /app-status`); its end reaches one Inbox item (`opens.to === 'onboarding'` opens the start
  page's checklist) and `desktop/notify-onboarding.ts` (a toast in front, a macOS notification behind, nothing while the
  project's checklist is drawn). Nothing goes in the header.
- **A set-up app never gates again.** Once an app has been set up (`ProjectAppStatusDto.setUpBefore`), a later run
  (Set Up Again, or a background re-proof) leaves the start page's pages and Start Pass alone, and
  `work-it-out-line.tsx` says it is running or that the last setup failed. The daemon keeps the fact (`wasSetUp` in
  `apps/daemon/src/onboarding/run-record.ts`), because every start makes a fresh record.
