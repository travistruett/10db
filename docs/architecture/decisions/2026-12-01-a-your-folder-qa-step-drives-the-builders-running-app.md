# A QA step in the builder's folder drives their running app, signed in as the dev-login user

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-12-01-frontend-work-gets-an-agent-browser-qa-step.md`. Its lane browser reached
  only servers the lane started, so a QA step whose project's copies run no app of their own checked by reading. A QA step in the
  builder's folder now also reaches the project's app address, signed in.

## Decision

### Reach

A QA step may reach the project's `appUrl` port, besides the servers its lane started, when all of these hold:

- the session's checkout is the project's own folder (`repoPath`);
- the session is in no copy and no pass;
- `appUrl` is a loopback address the lane browser accepts (`localhost`, `127.0.0.1` or `[::1]`).

The step reaches that port whoever started the server on it. A port the lane's own ledger owns outright keeps
today's rule. The port is still refused in these cases:

- it is the daemon's or a lane proxy's port;
- nothing listens on it;
- no listener is on loopback;
- the process that accepts the probe connection is not one of the `lsof` listeners.

Nothing else gains reach. Implement and Review steps, copies (whether or not they run an app of their own), worktrees
and pass sessions keep the rules they had. The app is fixed when the session starts. In code:
`lane-browser/builder-app.ts` (`builderAppFor`), `LaneBrowserSession.builderApp`, and the builder-app rule in
`portVerdict` (`lane-reach.ts`).

### Sign-in

At that session's browser launch, the daemon seeds the browser context with the project's pictures storage
state (`browser/<project id>/state.json`), cut to the cookies of the app's host and the app's own origin
(`Pictures.laneSignIn`).

- **When no state is kept,** the daemon runs the pictures dev login first. As pictures already do, that may
  bring the builder's app up through the project's start command. This is intended, because QA can't run
  against an app that is down.
- **One dev login at a time.** Every dev login of a project's shared app runs one at a time (pictures', the
  Preview's, the check's and QA's), and lanes share one run.
- **A change mid-run.** A change to the app address or the dev login command stops a QA run before its state is
  written back.
- **Slow or failed sign-ins.** A sign-in still running after a second answers the call "10db is signing the
  browser in; try again in a minute". A failed one launches the browser unsigned. Its note is one sentence from
  a closed set. The dev login's output and the address it printed never reach a log, a note or a model. The
  start command's output never reaches a note or a model; a masked tail of it (addresses, queries and secrets
  masked, as the Inbox card shows it) may reach the daemon log.
- A project with no dev login command launches unsigned.

### Brief

That QA step is told three things:

- the builder's running app at `appUrl` serves this task's change, and it must not start or restart the app;
- it is signed in as the project's dev-login test user, or there is no dev login;
- it makes synthetic data with made-up names through the app's pages, and a criterion naming a persona the test
  user can't act as goes under "Not verified here", with why. Persona switching is a later task.

### Accepted costs

- **Synthetic data in the dev database.** QA writes synthetic data into the builder's local dev database,
  inside the dev-login tenant pictures already use, and several QA lanes share that user.
- **The lane can read the test user's session cookie.** A cookie on `localhost` is sent to every port, so a
  server the lane starts receives the dev-login test user's session cookie for the local dev stack. That user
  is local and for tests only, and the lane already drives it through the browser.

Both stay on the local dev stack, which is not live, so no hard limit is crossed
(`decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md`).

## Providers

| Account                   | Behaviour                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| Claude plan               | Reach, sign-in and brief as above.                                                         |
| Claude via Bedrock or key | The same: the reach rule, the sign-in and the seeded browser are daemon-side.              |
| Codex (ChatGPT plan)      | The same browser tools over the same MCP server, with the same brief and the same seeding. |

## Why

Our two main projects could not be driven by QA.

- Ampsio's tasks run in the builder's folder, and the project's copies run no app of their own. Its app is a Compose
  stack whose source is bind-mounted, so the running app at `http://localhost:8800` already serves a
  Your-folder lane's edits. The lane browser refused it, because the lane did not start it.
- Ampsio signs in through WorkOS, which a browser limited to loopback can't complete. Pictures already sign in
  daemon-side with the project's dev login, so QA reuses that.

The reach added is the one address the builder named as their app. The browser can't load anything beyond it.

Turned down:

- **A `browser_sign_in` tool.** It needs a contract and tool change on every provider. Seeding at launch needs
  neither. The session cookie is readable either way (see Accepted costs).
- **Keying on "the task has no copy".** A worktree-mode task has no copy either, and the builder's app does not
  serve its change.
- **Letting the lane reach the daemon for 10db's own UI**, as pictures do with the read-only dev UI token. It is
  its own decision. Until it is made, 10db's QA reaches `:1420`, finds the UI without its daemon, and lists those
  criteria under "Not verified here".
- **Giving a Your-folder QA step the project's app start command, where copies run their own app (`copyStartCommand`).** It would start a second stack on names every such lane
  shares, beside the builder's own.
