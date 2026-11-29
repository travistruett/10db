# A window onto another Mac updates by hand

- **Date:** 2026-11-28

## Decision

When a window showing another Mac (a host) finds the host's 10db speaks a newer protocol than the app, the
mismatch screen (`apps/desktop/src/shell/version-mismatch.tsx`) shows the host's commit and two ways to update
the app, and installs nothing itself:

1. `make install-app`, copied from the screen, run in the builder's 10db checkout after quitting 10db. It
   installs main's newest finished build and prints its commit, which the builder compares with the host's. The
   host's commit is shown for that comparison and is never passed to the script, which takes a branch or tag.
2. Use This Mac (`selectHost(null)`): this Mac's own daemon starts again, and its self-update brings the app up
   to main within minutes while Settings › Updates is on (a source run never updates itself). The builder
   switches back to the host after.

When the host is the older side, the screen says the host updates itself from main and that Install Now is in
its Settings › Updates, with Retry and Use This Mac. The shell gets no installer of its own.

## Why

- The self-update already lives in the daemon (`apps/daemon/src/self-update`): it stages a build, quits the
  app and installs it. A window onto a host runs no daemon of its own, so Use This Mac is the shortest way to
  reach that path without building a second one.
- An installer in the shell would have to fetch, check and swap the app it runs in, which is the work the
  daemon's two halves of `install-app.sh` do with a process outside the app.
- Cost: two clicks (Use This Mac, then switching back) or a terminal command, where one button could do.
- What would change it: a shell that stages and installs its own build, so a window with no daemon can update
  itself. Then the screen offers that one button instead.
