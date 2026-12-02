# QA drives the builder's running app

Size: Core (it widens the lane browser's reach, a sandbox rule, and hands it a sign-in credential). Three tasks on
one track, about 300 lines of code. It amends #1197's QA step
(`docs/architecture/decisions/2026-12-01-frontend-work-gets-an-agent-browser-qa-step.md`); the decision is
`docs/architecture/decisions/2026-12-01-a-your-folder-qa-step-drives-the-builders-running-app.md`. Status:
designed, not built. This pull request holds the plan only.

## Brief

**What changes for you.** A QA step on a task that runs in your folder now uses your running app instead of
reading code. On Ampsio that is `http://localhost:8800`, which already serves the lane's edits, since its source
is bind-mounted. 10db signs the QA browser in as the project's dev-login test user, the one pictures use, before
the step's first browser call. QA then makes made-up data through the app's pages and checks each criterion. A
criterion that names a persona the test user can't act as goes under "Not verified here". On 10db itself, the
step reaches `http://localhost:1420` with no sign-in, because none is needed (see the first call below).

**What it buys.** QA can drive the app on your two main projects. Today it can't: Ampsio's tasks run in your
folder, the project has no copy app command, and the lane browser refuses a server the lane didn't start.

**What could go wrong, and how we'd know.**

- *QA's data clutters your dev database.* It lands in the dev-login tenant that pictures already use, with
  made-up names. You'd see it in that tenant. This is the accepted cost.
- *The browser isn't signed in.* The sign-in can fail, or a kept sign-in can be stale. The first browser answer
  then says so, and QA lists the criteria that need a session under "Not verified here". It doesn't reject for
  that. The project's sign-in card, which pictures already raise, shows a failed dev login.
- *Wider reach than meant.* Only one port is added: your app address's port, on loopback, for a QA step in your
  folder. Every other step, every copy and every worktree keeps today's rule. The reach rule gets table rows,
  and the existing proxy test is extended through the wiring.
- *A sign-in token leaks.* The token stays daemon-side. The dev login runs in pictures' existing code, which
  never logs its output, and the browser gets only the kept cookies. The model gets a one-line note.

**Calls you might disagree with.**

1. **10db's own UI loads with no data.** The dev UI at `:1420` needs the daemon, and the lane browser refuses
   the daemon's port for every lane. On 10db, QA will see "Connecting to the 10db daemon…" and list its criteria
   under "Not verified here". Pictures solved this with a read-only dev UI token. Giving that token to a lane is
   its own decision, so it is left out of this plan.
2. **Sign-in at launch, not a `browser_sign_in` tool.** No contract or tool change is needed, and Claude and Codex
   behave the same. The cost: a dev login slower than a second makes the first call answer "10db is signing the
   browser in; try again in a minute", the way the browser download does today.
3. **"Your folder" means the session's checkout is your project folder,** not "the task has no copy". A
   worktree-mode task has no copy id either, but your app doesn't serve its change, so it keeps today's rule.
4. **A stale kept sign-in isn't refreshed for QA.** Pictures refresh it when a page lands elsewhere. If QA lands
   on a sign-in page, it says so and lists those criteria.

**What we need from you.** Nothing.

## Global Constraints

- Work only in the files each card names. In `apps/daemon/src/runner/runner.ts` change only `laneBrowserSession`
  (~line 1052), the `qaAppCommand` block (~3940) and the two places that pass it on (`buildSessionPrompt` ~4347,
  the `browser:` session ~4720). M1 is editing the rest of `runner.ts` at the same time.
- The dev login's output, the URL it prints, and the storage state are never logged, put in a note, sent to a
  model or written outside `<data dir>/browser/<project id>/`. A failure reaches the lane only as
  `SignInResult.problem`'s fixed sentences.
- Reach widens for one session kind only: a QA step whose checkout is the project's own folder (`repoPath`), on a
  project whose `appUrl` passes `laneUrlTarget`. The port is still refused when it is the daemon's or a proxy's
  (`fixedPortRefusal` runs first), when nothing listens, when no listener is on loopback, or when the process
  that accepts is not one of the `lsof` listeners (the probe stays).
- Copies, worktrees, Implement and Review steps, and pass sessions are unchanged, and so is the copy app command
  path.
- Code style: `as const` objects, no `any`, no `!`, typed errors. Tests per `.claude/rules/testing.md`: the
  reach rule is core sandbox behaviour, so it gets table rows and one extension of the wiring test. Nothing
  else gets a new test.
- No contracts change, no migration, no new MCP tool.

## Provider parity

All of it is daemon-side: the reach rule (`lane-proxy.ts` and `port-owner.ts`), the sign-in (pictures' dev login
under the gate sandbox), and the seeded browser context. The brief is the same text for every provider.

| Account                   | Behaviour                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| Claude plan               | The QA step reaches the app address, starts signed in, and gets the builder-app brief.                 |
| Claude via Bedrock or key | The same: nothing depends on the account.                                                             |
| Codex (ChatGPT plan)      | The same browser tools over the same MCP server. Screenshots still go to `view_image` as #1197 says. |

## Interfaces

```ts
// apps/daemon/src/lane-browser/builder-app.ts (new, exported from lane-browser/index.ts)
/** The builder's running app a QA step in their folder may reach and is signed in to. */
export interface BuilderApp {
  readonly appUrl: AppUrl;
  readonly port: number;
}
/**
 * The builder's app for a QA step whose checkout is the project's own folder, on a project whose app
 * address is a loopback URL the lane browser accepts (`laneUrlTarget`); null for every other session.
 */
export function builderAppFor(input: {
  readonly role: StepRole;
  readonly inBuilderFolder: boolean;
  readonly appUrl: AppUrl | null;
}): BuilderApp | null;

// apps/daemon/src/lane-browser/session.ts — LaneBrowserSession gains
  /** A QA step in the builder's folder: their running app, reached and signed in to; null otherwise. */
  readonly builderApp: BuilderApp | null;

// apps/daemon/src/lane-browser/lane-reach.ts — PortSession gains
  /** The builder's app port a QA step in their folder may reach, whoever listens; null otherwise. */
  readonly builderAppPort: number | null;

// apps/daemon/src/pictures/pictures.ts (LaneSignIn exported from pictures/index.ts)
export type LaneSignIn =
  | { readonly kind: 'signed-in'; readonly state: StorageState }
  | { readonly kind: 'no-dev-login' }
  | { readonly kind: 'failed'; readonly problem: string };
// Pictures gains
  /**
   * A QA lane's sign-in to the project's shared app: the kept state, or the dev login run first (the app
   * brought up before it) when none is kept, one run per project at a time. Answers no address or output.
   */
  laneSignIn(projectId: ProjectId, signal: AbortSignal): Promise<LaneSignIn>;

// apps/daemon/src/lane-browser/driver.ts
export type LaunchLaneDriver = (
  options: BrowserLaunch,
  clock: Clock,
  storageState?: StorageState,
) => Promise<LaneDriver>;

// apps/daemon/src/lane-browser/lane-browsers.ts — createLaneBrowsers deps gain
  /** Signs a builder-app session's browser in; absent, it launches unsigned. */
  readonly signIn?: (projectId: ProjectId, signal: AbortSignal) => Promise<LaneSignIn>;

// apps/daemon/src/briefing/prompts.ts — PromptInput gains
  /** For a QA step in the builder's folder: their running app, and whether 10db signs the browser in. */
  readonly qaBuilderApp?: { readonly appUrl: AppUrl; readonly devLogin: boolean };
```

Built and called as they are: `laneUrlTarget`, `portVerdict`, `fixedPortRefusal`, `createPortOwner`,
`createLaneBrowsers`, `launchPlaywrightDriver`, `withDeadline`, `readStorageState`, `runSignIn` (inside
`startPictures`), `getProject`, `checkoutOf`, `qaBrowserSection`.

## State table

| #   | Session                                                        | Reach                                         | Sign-in at launch                                                         | Brief                                                  |
| --- | -------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------ |
| S1  | Implement or Review, any checkout                              | today's                                       | none                                                                      | today's                                                |
| S2  | QA in a copy (copy app command or none)                        | today's                                       | none                                                                      | today's copy branches                                  |
| S3  | QA in a worktree that is not the builder's folder              | today's                                       | none                                                                      | today's no-command branch                              |
| S4  | QA in the builder's folder, loopback `appUrl`, dev login set    | today's + `appUrl`'s port                     | kept state, or dev login first; first answer notes "signed in"            | builder-app branch, signed in                          |
| S5  | as S4 with no dev login command (10db: `:1420`)                | today's + `appUrl`'s port                     | none                                                                      | builder-app branch, no sign-in                         |
| S6  | as S4, the sign-in still running after 1 s                     | as S4                                         | the call answers "10db is signing the browser in; try again in a minute" | as S4                                                  |
| S7  | as S4, the sign-in failed                                      | as S4                                         | launches unsigned; the note gives `problem`                               | as S4 (criteria needing a session go under Not verified) |
| S8  | QA in the builder's folder, `appUrl` null or not `laneUrlTarget` | today's                                       | none                                                                      | today's no-command branch                              |
| S9  | any QA, no lane browser                                        | none                                          | none                                                                      | today's no-browser branch                              |
| S10 | S4/S5, `appUrl`'s port: nothing listens, not loopback, another acceptor, or the daemon's port | refused with why | as S4                                                                     | as S4                                                  |

## Tracks and tasks

One track, one implementer, in order. Each task is green on its own.

1. `task-1.md`: reach. `builderAppFor`, `LaneBrowserSession.builderApp`, the builder-app rule in `portVerdict`,
   and the runner's session. Reach rows, plus one extension of `test/lane-browser.test.ts`.
2. `task-2.md`: sign-in at launch. `Pictures.laneSignIn`, the `signIn` dep and the "signing in" answer in
   `lane-browsers.ts`, `storageState` in the driver, and the wiring in `daemon/start.ts`. Extends the same
   wiring test.
3. `task-3.md`: the brief. The builder-app branch in `qaBrowserSection`, `PromptInput.qaBuilderApp` from the
   runner, the AGENTS notes, and the live check on Ampsio and 10db.

Review: one code-reviewer round on the branch after task 3 (Core). Live check: task 3's card.
