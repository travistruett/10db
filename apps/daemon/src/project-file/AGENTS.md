# A project's 10db.json

The format and the precedence rule are in `@10db/contracts` (`project-file.ts`); this module only reads
the file and records it on the project
(`docs/architecture/decisions/2026-12-08-a-committed-10db-json-names-a-projects-actions-and-wins-over-settings.md`).

- Only what the project folder's HEAD has committed is read, never the working tree or a copy's branch.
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
