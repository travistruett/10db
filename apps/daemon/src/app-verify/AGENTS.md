# app-verify

One check of an app, whoever asks: start it, sign the browser in, load the first page, stop at the first step
that fails, and say which as an `AppVerdict` (`packages/contracts/src/app-verdict.ts`).

- `verdict-rule.ts` is pure: which `VerifyStep` a start, a sign-in or a shot fails at, whether it blocks a pass's
  start (`blocksStart`: only the app itself failing does), what Check Sign-in calls it (`signInCheckStateOf`) and
  the sentence the builder reads (`verdictSentence`). It reads `ShotOutcome` and `SignInStep` by their string
  values as types, so this module makes no runtime import cycle with `pictures/`.
- `app-verifier.ts` runs the steps in order. It retries nothing (a picture run's one new sign-in when a page lands
  elsewhere stays that run's own) and throws `VerifyStoppedError` when its signal ends it.
  - `through: app` stops once the browser is signed in; `through: picture` loads the first page too.
  - It records the sign-in run (with its failing step and the folder's commit) except for an unsaved dev login,
    which never speaks for the saved command.
  - A verdict holds no command, address or token: problems go through `prose` and tails through `tail`.
- A 404 or 410 on the asked page is `ShotOutcome.NotFound`, a broken page, never clean.
- Only the dev login's steps (`failsSignIn`) count against a project's sign-in; a page that fails after a working
  sign-in (not found, overlay, no picture) is shown but never counted, announced or repaired.
- A dev login that only runs in a copy (`folderCommand` null, `SignInStep.Setup`) is no sign-in: nothing is noted.
- `VerifyOutcome.raw` is the failing step's unmasked words, for this daemon's own records; the verdict holds the
  masked ones, and only a masked text is cut.
- A pass whose app's check is blocked (`passes.copy_verdict.failed` set) takes no pictures: `openSite` skips them with "Pictures blocked: <sentence>", and the Preview's sign-in answers signed out with that sentence for a `sign_in_*` step. A new verdict is followed on `pass.changed` (`followVerdict`): a pass after a blocked one asks the skipped pictures again (`askAgain`); a dev login failing in a copy counts once per check against the project's sign-in record ("In a copy: …", `isCopyRecord`) when the folder's own check last passed, and a passing check of the folder never clears it (`SignInWhere`).
