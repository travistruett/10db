# A project has one app command per intent, told where it runs, and proves them in a throwaway copy

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-08-every-copys-app-command-is-told-a-port.md`,
  `decisions/2026-11-25-a-copys-pictures-come-from-its-own-app.md`
- **Amended by:** `decisions/2026-12-08-an-app-command-is-told-its-place.md`, for how a command tells a copy from the folder

## Decision

- **One command per intent.** A project keeps three: start the app (`appStartCommand`), sign in
  (`devLoginCommand`) and tear a copy down (`copyTeardownCommand`). The Copy App Command and the hidden copy dev
  login are gone. A switch, Copies Run Their Own App (`copiesRunApp`), says whether a copy runs the start command
  for an app of its own; `copyStartCommand` is the one reader every copy path uses.
- **Every run is told where it is.** A run of any of the three gets `PORT`, `TENDB_APP_URL` and
  `TENDB_COPY_ID`. In the builder's folder the address and port are the shared app's and `TENDB_COPY_ID` is set
  but empty, so a `set -u` script still runs; in a copy they are the copy's, as the amended decision gives them.
  The command adapts. A copy's start that prints no address is taken to serve at the address it was told, once
  something answers there; the project's own address and the daemon's port are still refused. A teardown never
  runs without a copy id.
- **Saved pairs are folded, nothing lost.** Migration 0174 folds each stored folder and copy pair into one
  command, `if [ -n "${TENDB_COPY_ID:-}" ]; then sh -c '<copy>'; else sh -c '<folder>'; fi`, quotes escaped so
  neither side can break into the other, and turns the switch on where a Copy App Command was set. Copy setup
  saves the same way (`foldCommands`), keeping the builder's text as the folder side.
- **Convention fills them on add.** Make targets `up` (or `dev-up`), `dev-login` and `copy-teardown`, else
  package.json scripts of those names run with the lockfile's package manager, fill the fields a new project
  left empty. `down`, `dev` and `start` never count. The switch is turned on when a start and a teardown were
  both found.
- **Each command shows its last real result**, and Test in a Copy runs all three in a throwaway copy of the
  folder's committed HEAD (journalled, torn down and removed in `finally`, and by the next start if the daemon
  died part way), with a picture of the signed-in page.
- **Set Up Sign-In proves in a copy.** The setup task fixes the repository's `dev-login` target or script and
  commits it; `save_dev_login` proves it in a throwaway copy at the task's HEAD and saves only on a signed-in
  picture. With the switch off or no start command it checks at the folder's app, saves, and a card says it is
  not proven in a copy and why. A run that ends without a save or `cannot` leaves a card saying what failed.

This is the daemon's work, the same on a Claude plan, through Bedrock or an API key, and on a ChatGPT/Codex plan.

## Why

Two variants of each command were the builder's to keep in step, and they drifted. Ampsio held a 46-line copy
app command and a dev login that signed in to the wrong app, and the builder learned of it only from "No before
and after pictures" posts. One command that reads where it runs, named by the repo's own conventions, leaves
nothing to keep in step, and a result shown beside each command, with a test that runs them for real, makes a
broken one visible in Settings rather than in Slack.

The switch is visible, not inferred: a start command that ignores `TENDB_COPY_ID` and `PORT` would restart the
builder's own stack from a copy, so running it in copies is the builder's call (`trust.builder-owns-setup`),
and Settings warns of exactly that. Unattended, 10db never runs an unproven start command in a copy, which is
why a sign-in setup on a project with the switch off is saved unproven and says so rather than turning it on.
`make down` is never taken as a teardown: in most repos it stops the builder's own stack, not a copy's.
