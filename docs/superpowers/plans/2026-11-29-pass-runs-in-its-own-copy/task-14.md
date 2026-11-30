# Task 14: dry run, 10db, orgtools and Ampsio each start a pass with nothing set up

Read the index's Brief and Global Constraints first. Size: Feature (verification, fixes found). Last; this
milestone does not merge until it passes (approved brief: "Ships only after a dry run").

**Where.** The dev window on the integration branch (`10db-dev-window` skill), its own data directory, never the
builder's installed data. Register each repository read-only from its checkout (`/Users/travistruett/Projects/10db`,
`/Users/travistruett/Projects/orgtools`, `/Users/travistruett/Projects/ampsio`; their paths from
`tendb.mjs project <name>`), on the account each uses in the installed app where the dev daemon has it (Ampsio's
ChatGPT plan is the Codex check). Apply the Workbench setup's page areas. Set nothing in App Preview or Delivery
beyond what the installed app's project already has, and no Copy App Command.

**First,** repeat task 1's check on the builder's installed 10db: a pass opened since then is discarded the same
way, so none is open when the build installs.

**For each project:**

1. Start Pass on one page. Record each progress line and its time, and the time to `ready`.
2. In the workspace: Open in Browser shows the page from the copy; a turn's picture is of the copy; Open in
   Editor opens the copy; Your folder's `git status` and HEAD are unchanged from before the pass.
3. Commit the page (a one-line copy change the agent makes), then close: 10db and orgtools open a draft pull
   request (close it unmerged after); Ampsio merges into `build` in its checkout only with the builder's go-ahead
   through the coordinator, else Discard.
4. Measure the copy: `du -sk` of its worktree (an upper bound on APFS clones), the app's resident memory (the
   process group's `ps -o rss`), and for Ampsio what the setup saved and the containers or databases it made.
5. After the close or Discard: the worktree is gone, the app's processes and any copy stack are gone.

**Expected per project** (spec §5.2): 10db serves `vite --port $PORT` in the copy with the read-only token;
orgtools serves `next dev -p $PORT` and its marketing pages render; its `/app` pages need its nginx and backend,
and since `next dev` answers 200 for them even with `/api` missing, the run checks an `/app` page shows data (not
only that the pass is `ready`) and records whether the compose rule sent the pass to the setup; Ampsio goes to the setup at once, which
saves a copy app command built on its copy-aware targets or fails with plain words.

**A failure** is fixed on the integration branch when the fix is the plan's (a rule, a word, a missed call),
reviewed as any card's fix; a gap that needs a product call (for example orgtools' backend can't run per copy) goes
to the builder through the coordinator as one decision with options.

**Report** in the pull request: per project the progress lines and times, the measurements, what the setup
saved, screenshots of the open pass, and any gap with what was decided.

**Tests:** none.
