# The account drawer has no Terminal sign-in

- **Date:** 2026-12-13
- **Amends:** `decisions/2026-11-06-connect-signs-an-account-in-from-the-app.md`

## Decision

The drawer of an account that signs in with a login offers **Connect** and **Check Sign-In**, and no "Sign in from
Terminal instead". No command to sign in is shown in the drawer.

In a window showing another Mac:

- A Claude plan's **Connect** opens the page on that Mac's screen, and the drawer says to finish it there over
  Screen Sharing, as the MCP and GitHub sign-ins do.
- A ChatGPT plan keeps one command, `ssh -N -L 1455:localhost:1455 <host>`, beside the Screen Sharing route. Its
  sign-in page calls back to port 1455 on the other Mac, so the forward is what lets the builder finish it in the
  browser in front of them. It forwards a port and signs nothing in; 10db cannot open it from a remote window.

## Why

The settings pages send nobody to a terminal (`decisions/2026-11-12-settings-sort-by-what-the-credential-is.md`),
and Connect does the same sign-in without one.

## Known gaps

- A sign-in whose browser never opens has Connect again and Cancel, and no other route.
- `claude auth login` with no terminal has not been observed; if it waits for a pasted code, the sign-in ends at the
  deadline or on Cancel.
- The daemon's sign-in cards in the Inbox still name a command to run.
