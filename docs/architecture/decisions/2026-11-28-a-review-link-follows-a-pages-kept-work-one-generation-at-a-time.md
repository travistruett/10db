# A review link follows a page's kept work, one generation at a time

- **Date:** 2026-11-28
- **Amends:** `decisions/2026-11-27-a-guest-sees-a-built-sandboxed-preview-never-the-dev-server.md`

## Decision

Built in part: the review commit, the guest build and server. Designed, not built: promotion, Held and Draining. The design is `~/Agents/notes/10db/specs/2026-11-28-10db-review-loop-design.md` (§3).

What stands from the amended record: a reviewer sees a production build, never the dev server; the guest
commands and their sandbox (the build with the project's hosts; the server, teardown and sign-in with none and
loopback on); Docker as the builder's switch, off by default; data and sign-in as the builder's choice, stated
in Settings; the bind check; what the sandbox does and doesn't confine.

What changes:

- **A link is made from a Workbench page and follows it,** not a commit the builder picks.
- **What is built is the review commit:** what Sign Off would put on the pass's branch for that page now.
  - A page in an open pass, not signed off: the pass branch's tip now, with the page's files as its kept commit
    has them (`refs/10db/passes/<pass>/<task>`) and the files of each unlanded shared change the page needs
    laid on.
  - A page with no kept commit yet, or signed off while the pass is open: the pass branch's tip.
  - A page that has left its pass: nothing new. The link stops following and serves its last live build.
- The review commit is unsigned, never pushed, and kept at `refs/10db/review/<link>/<generation>` until its
  generation ends. Other pages' unsigned work is not in it.
- **A generation is one build of one review commit,** with its own worktree and server. One is made when a turn
  of the page ends with a new kept commit, at a hand-edit fold, a sign-off or Rebuild. A raw ref move never
  starts one, and Publish only promotes a generation already built.
- **One guest build runs at a time on a Mac.** A newer commit replaces a queued one for the same link. At most
  three links are live.
- **A generation is promoted only after its server answers the link's route and passes the bind check.** A
  failed build leaves the live one serving. The one before keeps serving requests made for it until its
  sessions move on, at most 15 minutes, then stops.
- A generation that contains a reviewer-driven turn the builder hasn't published is held, not promoted
  (`decisions/2026-11-28-a-reviewers-notes-may-reach-an-agent-when-triage-is-on-and-nothing-reviewer-driven-goes-live-without-publish.md`).
- **Every note and session carries the generation it was made on.** A crop is taken on that generation when it
  is still up, and is labelled as 10db's reconstruction.
- **Two generations don't share a schema by default.** Each generation's commands get its number and make their
  own data, unless the project declares that its schema changes are safe for two versions at once.
- **The door no longer forbids framing.** The amended record's policy sent `frame-ancestors 'none'`; the app is
  now framed by the review shell
  (`decisions/2026-11-28-the-review-shell-has-its-own-origin-and-frames-the-app.md`).

## Why

- **The builder's ruling:** share work in progress now, behind one link that keeps up, so a reviewer isn't sent
  a new link per change.
- **Why not "the page's branch".** A page has none. Its work is uncommitted in the builder's folder and kept per
  turn at a ref (`decisions/2026-11-09-a-turns-work-is-kept-at-a-ref.md`). The kept commit is a whole tree and
  builds alone, but a change the page made in a shared area lives on the pass's shared chain until sign-off, so
  a build of the kept commit alone can be missing a component the page uses, and its base goes stale when
  another page's sign-off moves the tip.
- **Why "what Sign Off would land".** It is a definition the builder already knows, it stays true through
  sign-off, and it shows one page, not a neighbour's half-done turn.
- **Why turn ends, not ref moves.** A turn's end is when the work is whole enough to keep. Ref moves would build
  per commit of a commit tool and race the agent.
- **Why a ref per generation.** A later keep moves the page's ref on, and a worktree must not be built from a
  commit git may collect.
- **Why generations.** A page loaded from one build asks for that build's files. Swapping the server under it
  breaks an open tab, and a failed build must not take a working preview down.
- **Turned down:** following the pass's branch only (it shows signed-off work and misses the page being
  discussed); building the builder's folder as it is (other pages' work and dirt from before the pass); a live
  sandboxed dev server (the amended record's reasons stand).
