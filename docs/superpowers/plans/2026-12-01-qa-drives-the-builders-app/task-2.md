# Task 2: the daemon signs the QA browser in at launch

Read the index's Brief, Global Constraints and "Sign-in runs and events" first. Size: Core (it hands a credential
to a lane's browser). Depends on task 1 (`LaneBrowserSession.builderApp`). Implements the decision's **Sign-in**
section and the cookie line of **Accepted costs**.

**Files:**

- `apps/daemon/src/pictures/pictures.ts`:
  - the `LaneSignIn` type and `Pictures.laneSignIn`;
  - a per-project lock in `signInOnce` for the shared app;
  - the abort in `onProjectChanged`.

  Export `LaneSignIn` from `pictures/index.ts`, and the `StorageState` type if the lane browser needs it by name.
- `apps/daemon/src/pictures/sign-in.ts`: one check of `signal.aborted` right before `writeStorageState`. An
  aborted run returns a failed result and writes nothing.
- `apps/daemon/src/pictures/sign-in-output.ts`: `laneSignInProblem`. Rows go in `sign-in-output.test.ts`.
- `apps/daemon/src/lane-browser/driver.ts`: `LaunchLaneDriver` takes `storageState?`.
- `apps/daemon/src/lane-browser/playwright-driver.ts`: `launchPlaywrightDriver` passes it to `newContext`.
- `apps/daemon/src/lane-browser/lane-browsers.ts`: the `signIn` dep, the sign-in wait in `launchBrowser`, and the
  notes.
- `apps/daemon/src/daemon/start.ts`: `createLaneBrowsers({... signIn })` (~line 1697), reading the `pictures`
  `let` (declared ~1245, set ~3340) at call time.
- Test: `apps/daemon/test/lane-browser.test.ts`, extended only.

**Implements, exactly:**

```ts
export type LaneSignIn =
  | { readonly kind: 'signed-in'; readonly state: StorageState }
  | { readonly kind: 'no-dev-login' }
  | { readonly kind: 'failed'; readonly problem: string };
laneSignIn(projectId: ProjectId, signal: AbortSignal): Promise<LaneSignIn>;
export function laneSignInProblem(problem: string): string;
export type LaunchLaneDriver = (
  options: BrowserLaunch,
  clock: Clock,
  storageState?: StorageState,
) => Promise<LaneDriver>;
readonly signIn?: (projectId: ProjectId, signal: AbortSignal) => Promise<LaneSignIn>;
```

**Calls:** `readStorageState(dataDir, projectId, null)`, `signInOnce` and `runSignIn(project, signal)` (no
`site`: the shared app, with `appUp` bringing the stack up first), `shootableAddress`, and
`withDeadline(clock, ms, work, stop, signal?)`.

**`laneSignIn` (in `startPictures`, modelled on `signInForPreview`).**

1. Call `whileRunning()`.
2. With no `devLoginCommand`, answer `no-dev-login`.
3. With no `appUrl`, or `shootableAddress` null (the daemon's port), answer `failed`.
4. When a state is kept, answer `signed-in` with it cut (below).
5. Otherwise join or start the project's run in `laneRuns: Map<ProjectId, { abort: AbortController; done:
   Promise<StorageState | null> }>`:
   - The run's controller is in `nowRuns`, so `stop()` ends it. `onProjectChanged` aborts it before it calls
     `forgetStorageState`, when the address or the command changed.
   - It goes through `signInOnce`'s per-project lock. The lock lives only inside `signInOnce`; no caller takes
     it, and `laneSignIn` never holds it around `runSignIn` or `signInOnce`. The re-read is an option on
     `signInOnce`, passed through `runSignIn` (`reuseKept: true`): after acquiring the lock and before `appUp`,
     it returns the kept state when one now exists. The chain is `previous.then(run, run)`, so a rejected or
     aborted holder still releases. A waiter checks its `signal` when it acquires and returns null without
     running.
   - The run's own resulting state (steps 5 and 6) is cut the same way as a kept state before it is handed to
     the lane.
   - Its `laneRuns` entry is deleted in `finally`.
   - A lane whose session ends stops waiting on its own `signal`, but doesn't abort the run other lanes share.
6. A null result answers `failed`.

**Cutting the state.** Keep only cookies whose `domain` is the app's host (`new URL(appUrl).hostname`, with or
without a leading dot, IPv6 brackets stripped on both sides, so `[::1]` matches `::1`), and only the `origins` entry whose `origin === appUrl`.

**The lock.** `signInOnce` with no copy site chains on a per-project promise, so the shared app's dev logins run
one at a time: captures, Preview, Check Sign-in and QA. A copy's sign-in (`site.copy` set) is not locked, as
today.

**The closed set (`laneSignInProblem`).** Every `failed.problem` goes through it. A `problem` that:

- starts with "The app did not start" becomes exactly "The app did not start". `signInOnce` appends `ensureApp`'s
  `why`, which holds the start command's unmasked output tail (`app-start.ts` ~199-213).
- is one of `devLoginProblem`'s sentences, "The dev login command printed no address on …", "The browser could
  not sign in at the address the dev login printed", "The project has no app address" or `APP_URL_IS_DAEMON`
  passes through. Match them by exact text, or by a fixed pattern for the exit code, the seconds and the app
  address.
- is anything else becomes "The dev login did not sign in".

The patterns are anchored whole-string (`^...$`), and the address part matches a loopback origin only. Add one
table row: a passing sentence with a second line appended gives the default "The dev login did not sign in".

**In `lane-browsers.ts` (S4-S7).** In `launchBrowser`, place the sign-in wait right after the build check and
its `isClosed() || isEnded(entry)` check (~line 190), before `openBrowserLedger`. It applies when
`session.builderApp !== null` and `deps.signIn` is given:

1. Memoize the sign-in on the entry: `entry.signingIn ??= deps.signIn(session.projectId,
   entry.end.signal).catch(() => ({ kind: 'failed', problem: '10db could not sign the browser in' }))`.
2. Wait for it with `withDeadline(deps.clock, SIGN_IN_CHECK_MS /* 1_000 */, ..., signal)`. If it hasn't settled,
   throw `LaneBrowserError('10db is signing the browser in to <appUrl>; try again in a minute')` and keep the
   memo (S6). This is the `FETCHING` pattern.
3. Once it has settled, clear the memo in `finally`, so a relaunch reads the kept state fresh.
4. `signed-in`: later, in `launches.one`, call `deps.launch(options, deps.clock, state)`. The launch's notes get
   "10db signed this browser in to `<appUrl>` as the project's dev-login test user".
5. `failed`: launch unsigned, with the note "10db could not sign this browser in: `<problem>`" (S7).
6. `no-dev-login`: launch unsigned with no note (S5).

`launchBrowser` returns `Running`, so pass the note out through `entry.carry` or a field on `Running`. Never log
the state.

The existing `IDLE_CLOSED`, `STOPPED` and `RESTARTED` notes say "sign in again". They stay: a relaunched
builder-app browser is seeded again, and the sign-in note that follows says so.

**`playwright-driver.ts`.** `browser.newContext({ ..., ...(storageState === undefined ? {} : { storageState }) })`.
The camera does the same (`playwright-camera.ts` ~463).

**`start.ts`.**

```ts
signIn: (projectId, signal) =>
  pictures === null
    ? Promise.resolve({ kind: 'failed', problem: 'The dev login did not sign in' })
    : pictures.laneSignIn(projectId, signal),
```

**Tests.**

- `sign-in-output.test.ts`: a `laneSignInProblem` table. Rows: "The app did not start: …the command exited 1
  \n<tail>" gives the bare sentence; each passing sentence is kept; an unknown text gives the default. This is
  a pure rule table guarding a secret leak.
- `test/lane-browser.test.ts`, extended only. Task 1's builder-app session gets a `signIn` dep answering
  `signed-in` with a one-cookie state. Assert that the fake `launch` received that state as its third argument,
  and that the session with `builderApp: null` launched with none.

Value card for the commit:
`Value: protects=only a builder-app QA session's browser is seeded with the project's sign-in, and a lane reads
no command output; fails_when=the state is not passed or reaches another session, or a start command's output
passes into a lane's note; why_new=credential and command output handed toward a lane (core, permissions);
no_claim=that the dev login works, the state is fresh, or the run table's races hold`.

No test for the 1 s answer, the notes, the lock or the run table: the code reviewer checks them against the
index's table.

**Check it.** `pnpm exec vitest related` on the changed files, plus typecheck and lint of the daemon. Live: task 3.
