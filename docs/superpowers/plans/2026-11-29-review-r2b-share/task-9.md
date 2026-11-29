# Task 9: the migration, generated last; the recipes run; the docs and the spec's amendments; the live check

Read the index's Brief and Global Constraints first. Size: Core (a migration). Track A, last of all, once
tasks 1 to 8 are merged into `feat/review-r2b`. **The coordinator deploys the router** and handles its token;
this card never calls Cloudflare.

**Files.**

- `packages/db/drizzle/`: task 1's provisional migration and its journal entry and snapshot removed; one
  migration generated.
- `apps/desktop/src/views/settings/review-limit-recipes.ts`: each recipe's words, fixed to what ran.
- Docs (below). No other code but a fix the live check turns up, which is reported first.

**Steps, in order.**

1. Check no other open pull request adds a migration: `gh pr list --state open --json number,files` and look
   for `packages/db/drizzle/` in each. If one does, stop and tell the coordinator: only one lands at a time.
2. Merge `origin/main` into `feat/review-r2b`. A conflict in the migration journal is resolved by taking
   `main`'s.
3. Delete the provisional migration's SQL, snapshot and journal entry; run the package's generate
   (`packages/db/AGENTS.md`); check the new file adds exactly `review_links.url` and
   `review_notes.crop_state` and touches nothing else; run the migration tests and `make precheck`.
4. Only now may a daemon from this branch start on a real data directory.

**The recipes, each run once under the gate's sandbox before it ships.** On the Mac, on a scratch project
with a small app and a local Postgres: set each recipe of `review-limit-recipes.ts` as the project's Start,
Teardown or Sign-In Command in Review Builds and share a page, so the command runs where a builder's would:
under the gate's sandbox, with no hosts and loopback on. For each, see the app serve from the data the recipe
names, and Teardown remove what Start made. Postgres tools default to a Unix socket in `/tmp`, which the
sandbox may refuse: expect to need `127.0.0.1`. Fix the file's commands and words to exactly what ran, and
write the same in `docs/review-guest-mode.md`. A recipe that can't be made to run under the sandbox is taken
out of the modal and named in the report; none ships unrun.

**Docs,** each made true by this milestone:

- **The spec** (`docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`), amended in place:
  - Brief and "3.1 Share": the dialog's fields (no "who handles notes", no "Mark decides" until R4); expiry of
    1 hour, 1 day, 7 days or 30 days; Create's order as built; step 5's "once" goes.
  - "1. Decisions", smaller calls: "The link is shown once" becomes the kept address and why (lanes and the
    gate can't read the data directory; the router keeps only the hash; End All and New Link end it).
  - "3.6 Link states": End All ends every link; End Sessions is one link's epoch; no per-session list; New
    Link, End Sessions and Extend change the Mac first; the Broken notice.
  - "4.1": crops as built (the note's own generation only; the route check). "4.2": the card closes when its notes are sent; Open in Workbench is
    primary and finds the page by the link's task; a crop is a picture of the page's task.
  - "6. Trust and limits": Reading secrets names the address in the database and what a copied database or
    backup holds; the loopback paragraph says localhost is not narrowed in R2b and why; the reviewer's
    browser policy, as a guard against a careless build and not a boundary (a page can still navigate away).
  - "8.": the two columns, `ReviewLinkExpiry`, the picker's messages, `PROTOCOL_VERSION` 17.
  - "9.": R2b's tests as built (the index's call 1), in place of the one e2e sentence.
  - "10.": row 12 settled, with task 6's words from `pictures/AGENTS.md`.
  - "Carried from the old spec": the settings text row points at the builder's exact words; "Guest Preview"
    reads "Review Builds".
- **`docs/superpowers/plans/2026-11-28-review-r1-the-road.md`,** call 4: one line that a link now lasts up to
  30 days.
- **A decision record,** in `docs/architecture/decisions/` in its README's format: a review link's address is
  kept in 10db's database (the ruling, the Keychain as the choice not taken, the cost).
- **`docs/review-guest-mode.md`,** the full guide the modal names: its status line; the settings card's name
  ("Review Builds", not "Guest Preview") wherever it appears; its quote of the sandbox text replaced by the
  index's exact words; a section "Ways to limit what a reviewer can reach" with the recipes as they ran, and
  that localhost is not narrowed and why; Browser Hosts as applied (the policy's text, and that an unlisted
  font or script host is blocked); the picker's tag and `picker: off`. More backends are added when a project
  needs them.
- **`docs/security.md`** ("Review links") and **`docs/architecture/03-trust-boundaries.md`** §4: the kept
  address; the picker's script on the app's origin and what a frame message can do (a build can draw a fake
  asleep screen in its own frame); the browser policy, in the words "a guard against a careless build, not a
  boundary".
- **`docs/review-router-setup.md`:** the redeploy R2b needs, as the coordinator's step.
- **`apps/desktop/e2e/AGENTS.md`,** flow 8's row: the share refusal, and a reviewer's notes as a card, chips
  and one message.
- Module notes are each task's own; check that `review-links/`, `review-door/`, `apps/router/`,
  `apps/desktop/src/picker/`, `pictures/`, `views/inbox/`, `views/workbench/` and `views/settings/` say what
  was built.

**The live check, by hand, after the coordinator's deploy.** Build first, in this order:
`pnpm --filter @10db/desktop build:app` (it writes `dist-app/review-picker.js`), then the daemon's build
(`apps/daemon/scripts/build.ts` copies `dist-app/` beside the bundle as `app/`, where `pickerFile` looks). A
daemon run from source needs only the first. On the Mac, with the real router: share a page of
10db's own UI; open the link in a browser; Select on Page, pick an element, send one note with it and one
without; see the Feedback card with a crop, Open in Workbench, send the chips, see the card close; Copy Link
again from the list; New Link, and see the old address refused; End All. Report each step with a screenshot.
A step that fails is reported, not patched around.

**Tests.** The migration tests, as they are. None added.

**Spec:** "8. Data and contracts" (one migration a milestone, generated last); "9. Tests and docs" (Docs).
