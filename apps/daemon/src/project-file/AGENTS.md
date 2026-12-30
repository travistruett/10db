# A project's 10db.json

The format and the precedence rule are in `@10db/contracts` (`project-file.ts`); this module only reads
the file and records it on the project
(`docs/architecture/decisions/2026-12-08-a-committed-10db-json-names-a-projects-actions-and-wins-over-settings.md`).

- Only origin's base branch is read, at the commit `Git.remoteTrackingCommit` gives for
  `refs/remotes/origin/<base>`, never the folder's HEAD, its working tree or a copy's branch: lanes commit
  there, and what the file names is run. With no such ref nothing is read and Settings rules, except for a
  project with no `origin` remote, whose own `refs/heads/<base>` is the base. Lanes write that branch and the
  file names commands that run in the builder's folder, so only the file of 10db's own landed Commit
  (`onboarding.landedCommit`) is taken from it; any other file keeps the last snapshot and raises one Inbox item
  (`projectFileChangedCardInput`).
- `toProjectDto` lays the file over Settings, so `appStartCommand`, `devLoginCommand` and
  `copyTeardownCommand` are what runs. What Settings itself holds is `repoFile.settings`.
- Never write a project's command column from a `ProjectDto` field the file names: that copies the
  file into Settings. A daemon or UI writer that fills those columns by itself checks `repoFile.actions` first.
- A file that cannot be used leaves Settings in charge and records why; a git failure keeps the last
  reading.
- The file is read at start, every minute, when a project is created, and before Settings' commands
  are listed or tested and a pass opens. Lane copies rely on the timer.
- Who uses the file beyond the overlay: `preview/pass-apps.ts` runs the `setup` action before a pass
  copy's app (`pictures/copy-setup-action.ts`), and `daemon/project-file-proposal.ts` opens the pull
  request that adds a missing file, from `daemon/command-conventions.ts`'s detection.
- The `setup` action in a pass's copy: the pass's port is picked and stored first, so the action and the
  app read one `PORT` and one `TENDB_APP_URL`. While it runs the pass's view names it
  (`PassViewDto.copySetupAction`, from memory, announced by `PassChanged`), and the Workbench shows a
  Setup stage. A failure fails the copy at `PassCopyStep.SetupAction`, and Try Again starts there. Its last run is kept like the other intents' (`AppCommandIntent.Setup`).
- A failing app command or sign-in the file names fails the pass at its app step, with its output, and
  starts no Work It Out repair.
- **The builder's commit of the file.** While the base has no file but the onboarding run holds a commit
  (`onboarding.proposal`), the snapshot is that proposal (`from: proposed`, with its sha and pull request).
  Its actions are used when the commit changes `10db.json` alone, or was landed in the folder; otherwise the
  snapshot is unusable with a sentence saying it works once the pull request merges. A base file wins at once
  and clears the proposal. A reader that passes no `proposal` leaves a proposed snapshot as it is, so a pass
  opening between sweeps never drops it. While an unpushed folder landing is proved again, or after that proof
  failed, `onboarding.proposal` and `landedCommit` still answer with it.
- **`provedAt`** is when a setup run last proved the file's commands (`onboarding.fileProof`). With it a file that names
  `app` turns copies running the app on without a teardown, and `lastCommandRuns` counts it as a run
  (`decisions/2026-12-30-a-proof-that-a-copy-cleans-up-lets-copies-run-the-app.md`). A reader that passes no `proof` keeps it while
  the commands are the same. The onboarding's `ended` reads the file again, so a commit counts at once.
- **`baseRead`** tells the onboarding run what the base did since the last read: its file changed (the first
  look after a start does not count), or it moved over these paths (`Git.filesChangedBetween`). The run
  marks its commit merged when the base's file holds the draft, and proves again in the background when
  another file is there, or a path it reads moved under a setup that is merged or landed in the folder.
- **`propose-pr.ts`** is the one push and pull-request half: the first proposal
  (`daemon/project-file-proposal.ts`, replacing the branch) and Commit (`onboarding/commit.ts`, leasing it) both
  end there. The branch is `10db/add-10db-json`.
- A project the onboarding has a run for is never proposed a file by `project-file-proposal.ts`; the sweep
  reads its commit's pull request instead (merged, or closed unmerged).
- The `copy` profile (`@10db/contracts` `copy-profile.ts`) rides in `ProjectFileSnapshot.copy` (a JSON column
  with a null default, no migration). `copyStartCommand` and `copySignInCommand` build a copy's commands from
  it, so a caller passes the project with its `repoFile`; the folder's commands never read it. A profile's
  `teardown` is `copyTeardownCommand`, and a profile turns copies running the app on
  (`decisions/2026-12-08-10db-names-starts-and-removes-a-copys-compose-stack.md`).
- A pass resolves its effective Settings, actions, copy profile and folder address once into the validated
  `pass-app:<pass id>` app setting before setup or start side effects. Every pass app, sign-in and picture read
  goes through that snapshot; teardown keeps every command an explicit reconfiguration may have started. The
  record is identity-bound to the pass, copy and start commit, and is deleted only once the copy is gone.
  Preview Command and the ready selector are pinned too. Deduplicate cleanup by commit and trimmed
  command, including the legacy pass fields.
