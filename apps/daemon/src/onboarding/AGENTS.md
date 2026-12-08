# onboarding

What 10db works out of a project's app when it is added: one run per project, kept as the app-setting
`onboarding:<projectId>` (`run-record.ts`, zod `OnboardingRecord`) and read by the window as `OnboardingRunDto`.

- **Notice reads, never runs.** `repo-facts.ts` reads the repository at one commit from the object store
  (`Git.filesAt`, `fileAt`): `refs/remotes/origin/<base>`, else the local base branch for a project with no origin.
  No model, no working tree, no command. `compose-facts.ts` and `make-facts.ts` are its pure parsers: compose `name:`,
  published ports, profiles and shared volumes; Makefile targets, start variants (`make up EXTRAS=1`: a recipe line
  that passes `--profile <p>` to an `up`, with the variable it names) and `startRecipe` (a make target's recipe and
  its prerequisites', the Makefile's own top-level lines, and one level of script file it runs).
- **`draft-rule.ts` is pure** and drafts `10db.json`'s actions in this order: the base's file, Settings, the
  conventional make targets and package scripts, a framework's serve command with `http://localhost:${PORT}`, a
  Procfile's `web`. A compose stack that publishes a port and has no start of its own gets no app command: a copy needs
  its own project name and port, so the draft says so and stays a stack (`noApp` false, `fixedComposeName` set).
  The variant is never in the draft's command; it is recorded in `variant`.
- **The fixed-name guard.** `fixedComposeName` is a compose `name:` that the start's recipe (`startRecipe`) does not
  adapt to the copy: no `TENDB_COPY_ID`, `TENDB_COPY_NAME`, `TENDB_PLACE` or `TENDB_COMPOSE_PROJECT`, and no `-p` or
  `--project-name`. Prove refuses to start such a stack, since `compose up` from it would take over the builder's own.
- **`noApp`** ends the run `no_app` with one sentence and no card or notification.
- **One run per project.** `onboarding.ts` owns it; every start goes through `start`, which joins a run in flight.
  `stop()` aborts the runs and waits. A run that was aborted stays `noticing` until `recover()` starts it again.
- Until Prove exists the run ends `failed` at the Copy row with "Not proved yet".
- Sentences go through `maskedProse`, never an env value.
