# A project's 10db.json

The format and the precedence rule are in `@10db/contracts` (`project-file.ts`); this module only reads
the file and records it on the project
(`docs/architecture/decisions/2026-12-08-a-committed-10db-json-names-a-projects-actions-and-wins-over-settings.md`).

- Only origin's base branch is read, at the commit `Git.remoteTrackingCommit` gives for
  `refs/remotes/origin/<base>`, never the folder's HEAD, its working tree or a copy's branch: lanes commit
  there, and what the file names is run. With no such ref nothing is read and Settings rules.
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
  Setup stage. A failure fails the copy at `PassCopyStep.SetupAction`, and Try Again starts there, never
  in a setup session. Its last run is kept like the other intents' (`AppCommandIntent.Setup`).
- A setup session may not change what the file names, so a failing app command or sign-in the file names
  fails the pass at its app step, with its output, and starts no setup session.

- The `copy` profile (`@10db/contracts` `copy-profile.ts`) rides in `ProjectFileSnapshot.copy` (a JSON column
  with a null default, no migration). `copyStartCommand` and `copySignInCommand` build a copy's commands from
  it, so a caller passes the project with its `repoFile`; the folder's commands never read it. A profile's
  `teardown` is `copyTeardownCommand`, and a profile turns copies running the app on
  (`decisions/2026-12-08-10db-names-starts-and-removes-a-copys-compose-stack.md`).
