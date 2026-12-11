# apps/daemon/src/app-preview-health

One App Preview health line per project: whether its app starts, signs in and tears copies down, in one sentence.

- `health-rule.ts` is pure: `appPreviewHealth(inputs)` decides `off`, `failing` (the first failing step in
  pipeline order: 10db.json, setup, start, sign-in, teardown), `unchecked` or `working`. A command's run is kept
  by the command's text (`pictures/command-runs.ts`), so an edited command has no run and is `unchecked`; a
  teardown runs only when a copy is retired, so it never holds a line at `unchecked`.
- `health-monitor.ts` reads it from the database (`readAppPreviewHealth`) and `check(projectId)` compares with the
  last reading: a change logs once (`warn` failing, `info` otherwise) and emits `AppPreviewHealthChanged`
  (`entityType: 'app_preview_health'`). Callers: the command recorder, the sign-in reporter and `ProjectChanged`.
- Served as `ProjectCommandsDto.health`; the sentence is also what a picture post says when it was skipped for a
  failed sign-in (`PicturesDeps.appPreviewHealth`), so Slack, Linear, Settings and the Workbench read alike.
- The sentence and tail are masked (`maskedProse`, `loginOutputTail`): no token or secret leaves here, and no
  address but the loopback origin one of 10db's own sign-in sentences names, which says which port. The sign-in
  cards say the same sentence (`statedSignInFailure`).
- A run and a sign-in failure carry the project's settings as their caller read them (`CommandOutcome.appUrl`,
  `FailedSignIn.basis`), not as they stand at the write. Two callers read after the check began: the verifier
  after the app's start, and `countCopyFailure` when the verdict arrives.
