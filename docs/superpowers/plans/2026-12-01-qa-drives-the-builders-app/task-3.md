# Task 3: the QA brief for the builder's app, the notes, and the live check

Read the index's Brief and Global Constraints first. Size: Feature (brief text and docs), closing a Core
milestone. Depends on tasks 1 and 2. Implements the decision's **Brief** section, and **Reach** and
**Sign-in** in the module notes.

**Files:**

- `apps/daemon/src/briefing/prompts.ts`: `PromptInput.qaBuilderApp`, and a third parameter for
  `qaBrowserSection`.
- `apps/daemon/src/runner/runner.ts`: only the `buildSessionPrompt` call (~4347), which passes
  `qaBuilderApp` when task 1's `qaBuilderApp` is not null:
  `{ appUrl: qaBuilderApp.appUrl, devLogin: <the project's devLoginCommand> !== null }`.
- `apps/daemon/src/lane-browser/AGENTS.md`:
  - a **builder app rule** bullet after the compose rule, which says `builderApp` is fixed at session start (a
    changed app address takes effect at the next session);
  - in **Lifecycle**, the sign-in at launch, the 1 s "signing in" answer and the notes;
  - in **The driver**, the seeded context.
- `apps/daemon/src/pictures/AGENTS.md`: two sentences beside `signInForPreview`.
  - `laneSignIn` hands a QA lane the shared app's state, cut to its host and origin. When none is kept, it runs
    the dev login once per project, shared by every lane.
  - Its problems are a closed set (`laneSignInProblem`), and the shared app's dev logins run one at a time.
- `apps/daemon/src/guard/AGENTS.md`: the `appCommand` line says "the lane browser reaches only servers the lane
  started". Add: "or, for a QA step in the builder's folder, their app address
  (`decisions/2026-12-01-a-your-folder-qa-step-drives-the-builders-running-app.md`)".

**Implements, exactly** (as in the index's Interfaces):

```ts
readonly qaBuilderApp?: { readonly appUrl: AppUrl; readonly devLogin: boolean };
function qaBrowserSection(
  browser: boolean,
  appCommand: string | undefined,
  builderApp: { readonly appUrl: AppUrl; readonly devLogin: boolean } | undefined,
): string;
```

**The branch (S4, S5, S7).** Use it when `browser` is true and `builderApp` is given. It replaces the `start`
sentence and the "Sign in through the app's own pages" clause. The text may be reworded, but it keeps every
point:

> This task runs in the builder's own folder, and their running app at `<appUrl>` serves its change. Your
> browser reaches that address besides servers this lane started. Open it written exactly so: another spelling
> loads without the sign-in. Don't start or restart the app. If browser_open says nothing listens there, check by reading and
> list what you could not drive under "Not verified here".

With `devLogin`:

> 10db signs the browser in as the project's dev-login test user before your first browser call, and that
> answer's notes say whether it did. Don't sign in or out another way. If a page still asks you to sign in,
> say so and list the criteria that need a session under "Not verified here".

Without `devLogin`:

> The project has no dev login. If the app asks for a sign-in, list those criteria under "Not verified here".

Then, for both:

> Create the synthetic data a criterion needs through the app's pages, with made-up names and never real data.
> It lands in the builder's local dev database, under the test user. A criterion that names a persona the test
> user can't act as goes under "Not verified here", with why.

After that comes the current screenshot, `report_pages` and verdict text, unchanged. Don't reject for a criterion
that could not be driven.

When `builderApp` is absent, today's three branches are byte for byte the same (S2, S3, S8, S9). The opening
sentence about the persona stays.

**Tests.** None: brief wording is not core (`.claude/rules/testing.md`). The live check covers it.

**Live check** (Core: run it before review). On a dev daemon with this branch:

1. Ampsio, with its stack up at `http://localhost:8800`: queue a small Your-folder `ui` task with one checkable
   criterion. Watch the QA step. Its first browser answer notes the sign-in, the page loads signed in (not the
   WorkOS page), and it leaves a `browser_screenshot` per criterion. Check that no dev-login URL or token is in
   the daemon log or the session transcript: `grep` for `dev_login`'s printed path.
2. Open a port of another local server from the same QA session (for example Mailpit, `:8826`). It is refused
   (its compose stack was started outside the lane's copy).
3. Turn the app off and run a QA step. The answer is a refusal with "nothing listens on 8800", or pictures'
   `ensureApp` brings the stack up first.
4. 10db's own project (`http://localhost:1420`, no dev login): the QA step reaches the dev UI and lists its
   criteria under "Not verified here", because the daemon's port stays refused. That is the brief's first
   call. Record it if it differs.
5. Run a copy task's QA step on a project with a copy app command. Its brief and reach are as before.

Report the live result in the PR body. The brief there opens with what changed for the builder.
