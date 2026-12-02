# Task 2: the daemon signs the QA browser in at launch

Read the index's Brief and Global Constraints first. Size: Core (it hands a credential to a lane's browser).
Depends on task 1 (`LaneBrowserSession.builderApp`).

**Files:**

- `apps/daemon/src/pictures/pictures.ts`: the `LaneSignIn` type and `Pictures.laneSignIn`. Export the type
  from `pictures/index.ts`, and the `StorageState` type too if the lane browser needs it by name.
- `apps/daemon/src/lane-browser/driver.ts`: `LaunchLaneDriver` takes `storageState?`.
- `apps/daemon/src/lane-browser/playwright-driver.ts`: `launchPlaywrightDriver` passes it to `newContext`.
- `apps/daemon/src/lane-browser/lane-browsers.ts`: the `signIn` dep, the sign-in in `launchBrowser`, and the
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
export type LaunchLaneDriver = (
  options: BrowserLaunch,
  clock: Clock,
  storageState?: StorageState,
) => Promise<LaneDriver>;
readonly signIn?: (projectId: ProjectId, signal: AbortSignal) => Promise<LaneSignIn>;
```

**Calls:** `readStorageState(dataDir, projectId, null)`, `runSignIn(project, signal)` (no `site`: the shared
app, with `appUp` bringing the stack up first), and `withDeadline(clock, ms, work, stop, signal?)`.

**`laneSignIn` (in `startPictures`, modelled on `signInForPreview`).**

1. Call `whileRunning()`.
2. With no `devLoginCommand`, answer `no-dev-login`.
3. With no `appUrl`, answer `failed` "The project has no app address". When `shootableAddress` is null (the
   daemon's port), answer `failed` with `APP_URL_IS_DAEMON`.
4. When a state is kept, answer `signed-in`.
5. Otherwise share one run per project. Keep a `Map<ProjectId, Promise<StorageState | null>>`. The run has its
   own `AbortController`, added to `nowRuns` so `stop()` ends it. A lane whose session ends stops waiting on its
   own `signal` but doesn't stop the run other lanes share.
6. A null result answers `failed` with `signIns.get(project.id)?.problem ?? 'The dev login did not sign in'`.
   Those are the status line's fixed sentences, never the output.

It answers no URL, output or exit code.

**In `lane-browsers.ts` (S4-S7).** In `launchBrowser`, before `launches.one`, when `session.builderApp !== null`
and `deps.signIn` is given:

1. Memoize the sign-in on the entry: `entry.signingIn ??= deps.signIn(session.projectId, entry.end.signal)`.
2. Wait for it with `withDeadline(deps.clock, SIGN_IN_CHECK_MS /* 1_000 */, ...)`. If it hasn't settled, throw
   `LaneBrowserError('10db is signing the browser in to <appUrl>; try again in a minute')` and leave the run
   going (S6). This is the `FETCHING` pattern.
3. Once settled, clear `entry.signingIn`, so a later relaunch reads the kept state fresh.
4. `signed-in`: pass `state` to `deps.launch(options, deps.clock, state)`. That launch's notes get "10db signed
   this browser in to `<appUrl>` as the project's dev-login test user".
5. `failed`: launch unsigned, with the note "10db could not sign this browser in: `<problem>`" (S7).
6. `no-dev-login`: launch unsigned with no note (S5).

`launchBrowser` returns `Running`, so pass the note out through `entry.carry` or a field on `Running`. Either is
fine. Don't log the state.

The existing `IDLE_CLOSED`, `STOPPED` and `RESTARTED` notes say "sign in again". They stay: a relaunched
builder-app browser is seeded again, and the sign-in note that follows says so.

**`playwright-driver.ts`.** `browser.newContext({ ..., ...(storageState === undefined ? {} : { storageState }) })`.
The camera does the same (`playwright-camera.ts` ~463). The storage state's cookies are on `localhost`, so the
brief tells QA to open the app address exactly as written.

**`start.ts`.**

```ts
signIn: (projectId, signal) =>
  pictures === null
    ? Promise.resolve({ kind: 'failed', problem: '10db takes no pictures here, so it has no sign-in' })
    : pictures.laneSignIn(projectId, signal),
```

**Tests.** Extend `test/lane-browser.test.ts` only. Task 1's builder-app session gets a `signIn` dep answering
`signed-in` with a one-cookie state. Assert that the fake `launch` received that state as its third argument,
and that the session with `builderApp: null` launched with none (so a lane that isn't QA is never seeded). Put
both checks in the commit's value card:
`Value: protects=only a builder-app QA session's browser is seeded with the project's sign-in; fails_when=the
state is not passed, or reaches another session; why_new=credential handed to a lane browser (core, permissions);
no_claim=that the dev login itself works or the state is fresh`.

No test for the 1 s answer, the notes or `laneSignIn`'s branches: these are behaviours, not core rules.

**Check it.** `pnpm exec vitest related` on the changed files, plus typecheck and lint of the daemon. Live: task 3.
