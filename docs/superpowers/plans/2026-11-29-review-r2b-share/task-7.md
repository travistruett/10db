# Task 7: Share for Review, the links list, Review Builds, Ways to Limit This

Read the index's Brief, Global Constraints and the state table "Share, from the dialog to Ready" first. Size:
Feature: one implementer, end to end, one review that blocks only on bugs. Track B, after task 3; runs beside
task 5. About 370 lines, much of it lifted from the mock-ups
(`../10db-worktrees.noindex/r2b-mockups/apps/desktop/src/views/mockups/review-mockups.tsx`: `MenuScreen`,
`ShareFields`, `GuestLines`, `RefusedScreen`, `BuildingScreen`, `ReadyScreen`, `LinksScreen`, `GuestScreen`,
`LimitsScreen`).
The looks are the builder's rulings: build them as drawn, on real data.

**Files.**

- New `apps/desktop/src/daemon/review-link-queries.ts`: the list, one link, the share check, the address
  (never cached past the dialog or the copy: `gcTime: 0`), and a mutation per action. `daemon/events.ts`:
  `review_link.changed` refetches them.
- `apps/desktop/src/views/workbench/open-page-button.tsx`; new `share-for-review.tsx` (the dialog) and
  `share-steps.ts` (the pure step rule).
- `apps/desktop/src/views/settings/`: `remote-access-section.tsx`; new `review-links-table.tsx`,
  `review-builds-card.tsx`, `sandbox-alert.tsx`, `ways-to-limit-modal.tsx`, `review-limit-recipes.ts`; `project-pages-form.tsx`;
  `AGENTS.md`. `apps/desktop/src/views/workbench/AGENTS.md`.
- `apps/desktop/e2e/workbench.spec.ts`.

**Calls** (task 3's routes and task 1's DTOs, as the index gives them): `GET /review-share?taskId=`
(`ShareCheckDto`), `POST /review-links` (`CreateReviewLinkBody` with `expiresIn`), `GET /review-links`,
`GET /review-links/:id` (`ReviewLinkDto` with `progress`, `pageLabel`, `openNotes`, `feedbackCardId`),
`GET /review-links/:id/url`, `POST …/new-link`, `…/end-sessions`, `…/extend`, `POST /review-links/revoke-all`,
`DELETE /review-links/:id`; `PATCH /projects/:id` for the guest settings.

**What to build.**

- **The menu.** Share for Review… is the last item of the Mark Up Page split button's menu, after a divider,
  with the byline "One link for someone without 10db: they click the page and send notes." It shows wherever
  that menu shows, and for a window onto another Mac wherever the page's actions show.
- **The dialog,** by the Share table. While Ready is on screen it reads the address again at each
  `review_link.changed`: a New Link from the list shows the new one, and a 409 shows "This link was ended."
  - Subtitle: "<reviewer or 'The reviewer'> gets their own copy of <page> as it is right now, your
    uncommitted changes included. Your dev server is not touched."
  - Reviewer: an Autocomplete over the project's stakeholders (`usePeople`), grouped "People you ask", or any
    typed name; a picked person sends `stakeholderId`. Opens On: the page's routes, the page's own first.
    Expires: a SegmentedControl, "1 hour", "1 day", "7 days" (the default), "30 days". Password: optional, at
    least 8 characters, "Optional. Send it apart from the link."
  - The sandbox Alert (`sandbox-alert.tsx`: blue, light, the shield icon, title "What the reviewer can see and
    reach", the index's exact words, the reviewer's name in place of "Mark"), with **Ways to limit this**
    opening the modal below.
  - A refusal: the yellow Alert with the daemon's `words` and one link by its `code`: `no_router` to Settings ›
    Remote Access; `no_guest_commands` to Settings › App Preview › Review Builds; `no_loopback` and
    `no_sandbox` to Settings › Sandbox; `three_links` to the list; the rest none. Make Link is off.
  - Building: the four steps ("Copied the page as it is now", "Building <name>'s copy", "Starting it up",
    "Checking <name> can reach it from outside") from `progress` through `share-steps.ts`, the running one
    counting seconds; no log; Stop; "This takes a minute or two. You can close this window: the link appears
    in Settings › Remote Access when it's ready."
  - Ready: "<name> can open it now.", the address with Copy, then "Send it to <name>. It works until <date>,
    and their notes come to your Inbox. You can copy it again from Settings › Remote Access."
- **The links list,** under the Review Links router card: Reviewer; Page (label, then project · route);
  State (the dot and one plain line: Building, Ready, "Broken: <failure>", "Ended on this Mac; the router will
  be told"); Notes ("4 in the Inbox", linking the card, or None); Expires; and the row menu: Copy Link (reads
  the address, copies, forgets), New Link (a confirm: "<name>'s current link stops working at once."), Extend
  7 Days (off when `extendedExpiry` would leave the expiry where it is, with "Already at its longest"), End
  Sessions, Revoke (red, a confirm). No Rebuild until R3. End All above the table, red, with a
  confirm naming the count. An ended link leaves the list. A 502 from an action shows the
  daemon's sentence in the row.
- **Review Builds,** a `SettingsCard` under "Your App" in Settings › App Preview: the Alert ("the reviewer"),
  then Build Command, Start Command, Sign-In Command, Teardown Command, Docker and Browser Hosts, with the
  mock-up's descriptions, saved through the form's existing patch.
- **Ways to limit this** (`ways-to-limit-modal.tsx`, the mock-up's `limits` screen), opened from the Alert's
  link in the dialog and in Review Builds: a Modal titled "Ways to limit what <reviewer> can reach", one
  sentence ("<reviewer>'s copy runs your own commands, so you choose what data it uses. Pick what fits your
  app; each goes in Settings › App Preview › Review Builds."), an Accordion of the recipes, the Docker line,
  the full guide's line and Done. The recipes are static data in `review-limit-recipes.ts`, with no daemon
  route: the copy's own database for each version (Postgres), the same with SQLite, sample data, a read-only
  database user with its catch, and signing the reviewer in as a limited user. **Each command is its own
  block with its own Copy and a line saying where it goes:** a Start Command and its Teardown Command are two
  blocks, as are the SQL run once and the Start Command that uses it. Start from the mock-up's commands with
  Postgres reached at `127.0.0.1` (`-h 127.0.0.1`, `postgres://127.0.0.1/…`), never the Unix socket in
  `/tmp`, which the sandbox may refuse. They are unverified until task 9 runs each and fixes this file. The
  full guide is `docs/review-guest-mode.md`: a link when the app has an address for its docs, else the
  sentence `remote-access-guide.tsx` uses for a doc in the repository.
- Run it against a real daemon with a router connected (the stand-in:
  `pnpm --filter @10db/router standin`, after `pnpm --filter @10db/desktop build:app` so the picker's file
  exists) and attach screenshots of the form, a refusal, Building, Ready, the list, Review Builds and the
  modal. Then, in a browser: open the link, Select on Page, pick an element, send one note, and see the
  list's Notes column count it.

**State-table rows:** the Share table's rows down to "Building | the link turns Ready", as the dialog sees
them.

**Tests.**

- **`e2e/workbench.spec.ts`,** its first flow extended: with a pass open, the page's menu ends with Share for
  Review…; the dialog opens on the refusal that no router is connected, with Make Link off and a link that
  lands on Settings › Remote Access, where the links list reads empty (the e2e daemon starts with
  `reviewRoad`, as `daemon/options-from-env.ts` gives every daemon one, so the routes answer and Create's
  refusal is "no router", not 501: check that in the launcher before writing the step); Settings › App Preview saves a Build
  and a Start Command in Review Builds and shows them after a reload.
- No component test. `share-steps.ts` is a small pure table and gets no test of its own.

**Spec:** "3.1 Share" and "3.6 Link states" as the index's overrides amend them; the old spec's "5.4" (the
settings table) and "5.8 The desktop".
