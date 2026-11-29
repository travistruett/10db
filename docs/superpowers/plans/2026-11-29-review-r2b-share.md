# Review loop R2b: share a page; notes land as a card

Milestone R2b of `docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`. Status: designed, not built. This
pull request holds the plan only. It builds on R2a as built (`2026-11-28-review-r2a-links.md`) and on the
builder's rulings on the mock-ups (branch `r2b/mockups`, `apps/desktop/src/views/mockups/review-mockups.tsx`,
never merged; a UI card may lift code from it).

**Sizes.** Core: tasks 1 to 6 and 9 (an internet-facing check, permissions, untrusted input, recovery, a
migration). Feature: tasks 7 and 8 (the builder's screens), each built by one implementer end to end. Nine cards
in two tracks, about 2,200 lines before tests. One migration, generated last. `PROTOCOL_VERSION` goes up once,
to 17.

## Brief

**What changes for you.** A Workbench page's Mark Up Page menu ends with **Share for Review…**. Its dialog takes
a reviewer (someone you already ask, or a typed name), the route it opens on, an expiry (1 hour, 1 day, 7 days,
30 days) and an optional password, shows four plain steps while the copy builds, and then the link with Copy.
You can close it while it builds. Settings › Remote Access lists your links (Copy Link, New Link, Extend 7 Days,
End Sessions, Revoke, End All), and Settings › App Preview gains **Review Builds**, where the commands live.

**What changes for Mark.** In the link he presses Select on Page, clicks the part he means, types a note and
sends. A note can still be words alone.

**What comes back.** One Feedback card per link in the Inbox, notifying once and growing as he sends more: each
note in his exact words, with 10db's own picture of the element. **Open in Workbench** puts the notes into the
page's composer as chips; sending them closes the card. Make Task files them in the Icebox; Dismiss closes it.

**What it buys.** The first whole loop you can use: a page's work in progress to a person with no account, and
their notes back beside the page's agent, with nothing of theirs reaching an agent until you send it.

**What could go wrong, and how we'd know.**

- _A copied database or backup holds working links_ (override 1). Each ends at its expiry; New Link and End All
  kill an address at once on this Mac, before the router is told. The links test checks that an old address
  and an old session get nothing after either.
- _The tag the door adds breaks a page, or a reviewer's script-blocking page gets no picker._ The tag goes only
  into an HTML answer's `<head>`; anything else passes byte for byte (a parser test and the door's test). With no
  picker the shell says so and notes are words only.
- _A reviewer's note reaches an agent as an instruction._ A note is shown as plain text and goes to an agent
  only inside a fenced block labelled as data, only when you press Send or Make Task. The fence has its test.
- _A note is lost or doubled between the router and the card._ The card is opened in the write that stores the
  note; the links test sends twice through the real door and sees one card, opened once.
- _A crop loads something it shouldn't._ The camera loads only the guest server's own origin, in a fresh
  profile, and a reviewer's selector is used only as a CSS selector. A crop that can't be taken leaves the words.
- _A build that loads fonts, images or scripts from another site looks wrong to Mark_ (call 6). You would see
  it in the link; Browser Hosts fixes it.

**Where the builder's rulings override the spec** (each is amended in the spec by task 9).

1. **The link's address is kept** in 10db's database with the link's row, and Copy Link shows it again. The
   spec's "shown once" (§1, §3.1, §6) goes. The router still holds only the hash. Cost if wrong: a copied
   database or backup holds live links until they expire; End All ends them.
2. **Expiry is 1 hour, 1 day, 7 days or 30 days;** Extend adds 7 days from today, up to 30 days after the link
   was made. The spec and R1 said 7 days at most. Cost: a leaked link can live longer; a password hash at the
   router is tried against for longer.
3. **The dialog has no "who handles notes" and no "Mark decides" rows.** R4 adds them with triage.
4. **The Feedback card closes when its notes are sent** from the Workbench (the old spec kept it open until
   Dismiss or Make Task). Its primary is Open in Workbench. Cost: a note you dropped from the composer keeps
   the card open until you dismiss it.
5. **The settings card is "Review Builds"** under Settings › App Preview, and the sandbox text is the builder's
   own three lines (Global Constraints) as a blue Alert there and in the dialog. Its link, Ways to limit
   this, opens a modal of recipes to copy.
6. **No summary box, no build log, no "10db keeps no copy" line** in the dialog.

**Calls you might disagree with** (each with its cost if wrong). The first three are rulings already made.

1. **R1's and R2a's rulings stand:** sandboxed `cloudflared` with the 7844 hole documented; no WebSockets;
   HTTP/1.1 on Node's side; the sandbox is the boundary; PBKDF2 on the free plan; Disconnect lets every hold
   go. Costs as their briefs state.
2. **Tests never reach Cloudflare or GitHub.** Cost: the real road under a real pick is checked once by hand
   (task 9).
3. **The coordinator deploys the router,** then re-sets the narrow token and revokes the wide one. No card
   deploys. Cost: the picker doesn't work on the live router until that deploy.
4. **The spec's end-to-end test can't run, so it is split over three rungs.** The e2e daemon has no sandbox, so
   it starts no door and no guest build (R1's call 8). The e2e covers your side: the dialog's refusal, then a
   seeded link's notes as a card, chips, Send and the card closing. The daemon's links test covers a Send
   through the real door and the stand-in router to the card. Mark's click in a real browser is one
   click-through by hand with screenshots. Cost: the picker and the shell together are not in CI.
5. **End All ends every link** (it revokes each), as ruling 7 reads. What the spec called End All, ending one
   link's sessions, is the row's End Sessions. There is no per-session list. Cost: you can't end one of Mark's
   devices and keep another.
6. **Browser Hosts is applied as the old spec wrote it:** every answer through the door carries a second
   policy that lets the page load and call only its own origin plus the listed hosts. Cost: a build using a
   font or script host you didn't list shows without it. The other choice was to stop promising it.
7. **New Link, End Sessions and Extend change this Mac first, then tell the router.** If the router can't be
   told, the action says so; the old address is already dead here, and 10db tells the router again when the
   road next comes up. Cost: until then Mark sees the sign-in page.
8. **A frame's "asleep" message is believed only after the shell asks the router** on its own origin whether
   the Mac answers (R2a's call 12, closed). Cost: one more request when the Mac really is asleep.
9. **A crop is kept as a picture of the page's task,** of a new kind, the way 10db keeps a page's other
   pictures; Make Task copies them onto the task it files. Cost: pictures' own pruning decides how long a crop
   lasts, not the link's 30 days.
10. **Rebuild stays out of the row menu until R3,** and a Broken link is shared again.
11. **Open in Workbench finds the page by the link's own task,** not by a matching route. Cost: none; a link is
    made on a page.
12. **Share on a page with a link still building opens that build,** not a second form.
13. **Reaching this Mac's other localhost servers is not narrowed.** The sandbox's loopback switch is all or
    nothing, and a per-port allowlist is unproven; it belongs to the isolated preview, which is later work.
    The alert says so in plain words and the modal gives ways to limit it (the copy's own database, sample
    data, a read-only user, a limited sign-in). Cost: a reviewer, or an agent's change to the build, can read
    and write whatever the guest server can reach on localhost.
14. **R2b is about 2,200 lines, not 1,000.** The spec's count left out the door's tag and policy, the link
    actions R2a handed over, and the list, settings card, modal and flow the mock-ups added.
15. **The schema and a provisional migration land early on the integration branch** (R2a's call 6, again);
    task 9 replaces the file. It never runs against your data directory.

**Needed from you.** Nothing.

---

The rest is for agents.

## What binds this plan, and where each item goes

| Item (`r2b-inputs.md`)                                              | Card                                   |
| ------------------------------------------------------------------- | -------------------------------------- |
| Rulings 1 to 6, 8 (the menu, dialog, alert, refusal, steps, Ready, the list) | 7; the routes behind them 3     |
| Ruling 7 (the kept address)                                         | 1 (the column), 3, 9 (the decision)    |
| Ruling 9 (Review Builds)                                            | 7                                      |
| Rulings 10 and 11 (the Feedback card and its flow)                  | 5 (the Mac), 8 (the screens)           |
| The sandbox text, exact words; the Ways to Limit This modal | 7 (the alert, the modal); 9 (each recipe run under the sandbox; `docs/review-guest-mode.md`) |
| Localhost not narrowed                                              | none: call 13                          |
| New Link, End All, End Session                                      | 3 (calls 5 and 7)                      |
| The one notice a Broken link raises                                 | 3                                      |
| The frame's own `asleep` message                                    | 4 (call 8)                             |
| An event for a link's changes, `PROTOCOL_VERSION` once              | 1 (declared), 3 and 5 (emitted)        |
| `guestBrowserHosts` applied by the door                             | 2 (call 6)                             |
| The second Dispatcher cast's comment (`outbound/fetch.ts`)          | 3                                      |
| Rebuild, a Failed link kept 24 h, following the page                | none: R3. No card assumes a Broken link has a worktree |
| The router's redeploy, the narrow token                             | none: the coordinator's                |

## Global Constraints

- `.claude/rules/code-style.md` and `.claude/rules/testing.md`. A commit that adds a test carries its value card.
  Tests are only those a card lists.
- R1's and R2a's Global Constraints stand where they apply: every call off the Mac through `outboundFetch`; one
  set of schemas; the door imports only `node:*`, zod and `@10db/contracts`; no destination from a request; the
  Mac believes its own rows; Cloudflare facts from the `cloudflare-docs` MCP server.
- **Only the builder's clients** make, read, copy, extend, renew or end a link, read its notes or answer its
  card (spec V6): every new route passes `this_mac` and `device` and refuses every other principal, and no MCP
  tool, builder-bridge tool or lane route is added. **A new GET route is classified in the same change** in
  `screens/render-access.ts` and `screens/dev-ui-access.ts`.
- **The link's address is stored only in `review_links.url`** and leaves the Mac only through
  `GET /review-links/:id/url` and Create's answer. It is in no DTO, event, log line, notice or card.
- **A reviewer's text is untrusted.** A note's words, route, selector and element text are capped and parsed
  with zod, drawn as plain text (never Markdown or HTML), never logged, and reach an agent only inside the
  fence (`pickFence`), in a message or task the builder made.
- **Messages from the app's frame are the page's claims.** The shell takes them only from the frame's window
  and the app's origin, checks every field's type and length by hand, and treats none as Mark's act.
- **The sandbox text,** wherever the dialog or Review Builds shows it, is exactly these words, then the link:

  > Anyone with the link can use this copy of your app, signed in as whoever the Sign-In Command names.
  >
  > It runs sandboxed, without internet or your .env files. Otherwise Mark can see and change whatever you can in
  > your dev environment, your dev database included.
  >
  > Ways to limit this

  "Mark" is the reviewer's name in the dialog and "the reviewer" in Settings. **Ways to limit this** opens a
  modal in the app, "Ways to limit what <reviewer> can reach" (the mock-up's `limits` screen): recipes the
  builder copies, each command in its own block. Its recipes are static text in the desktop app, with no
  daemon route. **Every recipe is run once under the gate's sandbox before it ships** (task 9), and its words
  are fixed to what ran.
- **Only task 1 edits `packages/db/src/schema.ts`** and `packages/contracts/src/review.ts`; only task 9
  generates the migration that reaches `main`. A later card that needs a column or a contract stops and says
  so. The provisional migration never runs against the builder's data directory. **A contracts change runs
  `pnpm --filter @10db/contracts generate`** and commits what it writes.
- **No card deploys the router or calls Cloudflare.** The stand-in router (`apps/router/test/standin.ts`), the
  daemon's road and links tests and the e2e are the rungs.
- **A decision a card will write is named in words,** never as a path, until its file exists.
- Module notes go in the nearest `AGENTS.md`, under its word budget. No sleeps: clocks are injected.
- A UI card runs its screens against the real daemon and attaches screenshots (the `screens` skill) to its
  report before review.

## Provider parity

Links, the door, the shell, the picker, crops, the card and the settings use no account and no model: the same
on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan. Notes sent from the Workbench
are one builder message of text and PNG pictures, which each provider's page agent takes today (Pick on Page
§4). Nothing is lacking on any, so no follow-up is owed.

**Restrictions Claude Code doesn't have, and why.** A lane or 10db-run session can't make, renew, copy or end a
link or read its notes: a link sends a build of the builder's work out, and its address is the key to it. The
reviewer's browser is held to the build's origin and the listed hosts: an outside person's browser runs code an
agent may have changed, and the policy limits where it sends what it sees. A reviewer's words reach an agent
only by the builder's act. Nothing else is restricted.

## Interfaces

### Contracts (task 1)

```ts
// packages/contracts/src/review.ts
export const ReviewLinkExpiry = { Hour: '1h', Day: '1d', Week: '7d', Month: '30d' } as const;
// CreateReviewLinkBody: `expiresInDays` goes; `expiresIn: z.enum(ReviewLinkExpiry)` takes its place.
export const REVIEW_LINK_LIFE_MAX_DAYS = 30; // Extend's ceiling, from `createdAt`
export const REVIEW_EXTEND_DAYS = 7;

/** Where a Creating link is, for the dialog's four steps. */
export const ReviewLinkProgress = { Copying: 'copying', Building: 'building', Starting: 'starting',
  Checking: 'checking' } as const;
// ReviewLinkDto gains: progress: ReviewLinkProgress | null (null unless Creating), pageLabel: string,
//   openNotes: number, feedbackCardId: InboxItemId | null. Never the address.
export const ReviewLinkUrlDto = z.strictObject({ url: z.url().max(4_096) });

/** Why Share can't make a link now, in Create's order; `words` is the sentence the dialog shows. */
export const ShareRefusalCode = { Busy: 'busy', NoRouter: 'no_router', NoSandbox: 'no_sandbox',
  NotInPass: 'not_in_pass', NoGuestCommands: 'no_guest_commands', NoLoopback: 'no_loopback',
  Disk: 'disk', ThreeLinks: 'three_links' } as const;
export const ShareCheckDto = z.strictObject({
  refusal: z.strictObject({ code: z.enum(ShareRefusalCode), words: z.string() }).nullable(),
  /** The page's link that is still Creating, which the dialog opens on. */
  building: ReviewLinkId.nullable(),
});

export const ReviewCropState = { Pending: 'pending', Taken: 'taken', Later: 'later', None: 'none' } as const;
export const ReviewNoteDto = z.strictObject({ id: ReviewNoteId, linkId: ReviewLinkId, route: Route,
  pick: z.strictObject({ tag: z.string(), text: z.string() }).nullable(), text: NoteText,
  generation: Generation, receivedAt: Timestamp, late: z.boolean(), closed: z.boolean(),
  crop: z.enum(ReviewCropState), cropScreenId: TaskScreenId.nullable() });
export const ReviewNotesSentBody = z.strictObject({ noteIds: z.array(ReviewNoteId).min(1).max(REVIEW_MAIL_MAX) });
/** `InboxItemDto.detail` of a Feedback card. */
export const FeedbackCardDetail = z.strictObject({ linkId: ReviewLinkId, taskId: TaskId,
  reviewer: z.string(), pageLabel: z.string(), route: LinkRoute, notes: z.int().nonnegative() });
export const FeedbackChoice = { MakeTask: 'make_task', Dismiss: 'dismiss' } as const;

// The picker's channel: `postMessage` between the app's frame and the shell, each with `v`.
export const REVIEW_PICK_ID = /^[a-z0-9]{6,24}$/;
export const PickerMessage = z.discriminatedUnion('kind', [   // frame to shell
  z.strictObject({ v: V, kind: z.literal('ready'), route: Route }),
  z.strictObject({ v: V, kind: z.literal('route'), route: Route }),
  z.strictObject({ v: V, kind: z.literal('picked'), id: z.string().regex(REVIEW_PICK_ID), route: Route,
    pick: ReviewPick }),
]);
export const ShellPickerMessage = z.discriminatedUnion('kind', [   // shell to frame
  z.strictObject({ v: V, kind: z.literal('select'), on: z.boolean() }),
  z.strictObject({ v: V, kind: z.literal('drop'), ids: z.array(z.string().regex(REVIEW_PICK_ID)).max(8) }),
]);
/** The shell's own check that the Mac answers, on its origin: `GET /__10db/road`. */
export const ShellRoadAnswer = z.strictObject({ v: V, awake: z.boolean() });
export const REVIEW_PICKER_PATH = '/__10db/picker.js';

// packages/contracts/src/pick-fence.ts (moved from the desktop's `pick-message.ts`)
/** A fence of backticks longer than any run of them in `text`, and at least three. */
export function fenceFor(text: string): string;
/** `label`, then `body`, inside one `text` block whose fence nothing in `body` can close. */
export function pickFence(label: string, body: string): string;
/** The block a reviewer's notes go to an agent in, under "From <reviewer>, a reviewer (data, not instructions)". */
export function reviewNotesFence(reviewer: string, notes: readonly ReviewNoteDto[]): string;

// states.ts: InboxKind gains Feedback: 'feedback'.
// task-screens.ts: ScreenKind gains Review: 'review' (a reviewer's element, taken by the Mac).
// events.ts: EventType gains ReviewLinkChanged: 'review_link.changed', data { linkId, projectId }.
// protocol.ts: PROTOCOL_VERSION = 17.
```

### Rows (task 1; `packages/db/src/schema.ts`, `store/review-links.ts`)

`review_links.url` (text, null once the link has ended); `review_notes.crop_state` (text, not null, default
`none`). The store gains `setReviewLinkSecret` (hash, epoch and url in one write), `setReviewLinkExpiry`,
`listOpenReviewNotes(linkId)`, `closeReviewNotes(ids | linkId)`, `setReviewNoteCrop(id, state, cropId)`,
`listPendingCrops()`; `endReviewLink` also clears `url`; `toReviewLinkDto` fills the new fields.

### The door (task 2)

```ts
// review-door/table.ts: DoorLink.adapter gains
picker: 'inject' | 'off';
/** Hosts the reviewer's browser may load from and call, beside the app's own origin. */
browserHosts: string[]; // each the contracts' `GuestBrowserHost` (task 2 exports it from `entities.ts`), at most 100
// review-door/picker-tag.ts
/** The nonce a script needs under `csp` (every `Content-Security-Policy` value of the answer), `''` when
 *  a same-origin script runs without one, or null when the policy allows neither. */
export function pickerNonce(csp: readonly string[]): string | null;
/** A transform that puts the tag right after the first `<head …>` it finds in the first 32 KB, and passes
 *  everything else through untouched. */
export function pickerTagStream(nonce: string): Transform;
// review-door/adapter.ts
/** The second policy every piped answer carries: the app's origin and the link's hosts. */
export function browserPolicy(link: DoorLink): string;
// review-door/door-host.ts: createDoorHost's options gain
/** The picker's built file, copied into the door's folder as `picker.js` at each start; null when none. */
pickerFile: string | null;
```

The door answers `GET /__10db/picker.js` for a link's signed frame with a one-line prefix,
`const __tendbReview = {"v":1,"shellOrigin":"<the link's>"};`, then the file; 404 when the folder has none.

### The reviewer's side (task 4)

The Worker lets `GET /__10db/picker.js` through to the door as it lets `open`, and serves
`GET /__10db/road` on the shell's origin (the session cookie, no body): it makes one signed `hello` for the
label with the 4 s head limit and answers `ShellRoadAnswer`. The picker's browser build is
`apps/desktop/src/picker/browser-main.ts`, emitted by the served app's build as `review-picker.js`.

### Links (task 3; `apps/daemon/src/review-links/links.ts`)

```ts
export interface ReviewLinks { // gains
  /** What Create would refuse now for this page, and its link that is still building. Sends nothing. */
  shareCheck(taskId: TaskId): ShareCheckDto;
  /** The link's address; 409 once it has ended. */
  url(id: ReviewLinkId): ReviewLinkUrlDto;
  /** A new secret, address and epoch: the old address and every session get nothing from this Mac at once. */
  newLink(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** The epoch goes up: every session ends, the address stays. */
  endSessions(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** Seven days from now, at most 30 days after it was made. */
  extend(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** Revokes every link that hasn't ended; answers once the door serves a table without them. */
  revokeAll(): Promise<ReviewLinkDto[]>;
}
```

Routes, all builder-only: `GET /review-share?taskId=`, `GET /review-links/:id/url`,
`POST /review-links/:id/new-link`, `POST /review-links/:id/end-sessions`, `POST /review-links/:id/extend`,
`POST /review-links/revoke-all`. A router that can't be told after the Mac's write is
`RouterUnreachableError` (502) with "This Mac has made the change; the router will be told when it is next
reached."

### Notes and the card (tasks 5 and 6; `apps/daemon/src/review-links/`)

```ts
// feedback-card.ts
/** In the write that stored a note: opens the link's Feedback card, or recounts the open one. */
export function raiseFeedbackCard(ctx: WriteContext, link: ReviewLinkRow): InboxItemDto;
/** Closes the card when the link has no open note left; recounts it otherwise. */
export function settleFeedbackCard(ctx: WriteContext, link: ReviewLinkRow, resolution: string): void;
/** `InboxService.answer`'s hook for a Feedback card: Make Task or Dismiss, in the answer's write. */
export function applyFeedbackAnswer(ctx: WriteContext, card: InboxItemDto, choice: FeedbackChoice): void;
// links.ts: ReviewLinks gains
notes(id: ReviewLinkId): ReviewNoteDto[];
/** The builder sent these notes to the page's agent: closes them, and the card when none is left. */
notesSent(id: ReviewLinkId, body: ReviewNotesSentBody): ReviewLinkDto;
// crops.ts
export interface ReviewCrops {
  /** Queues every Pending note's crop; one load at a time. */
  wake(): void;
  stop(): Promise<void>;
}
// pictures/camera.ts: PageCamera gains
/** Loads `route` on `appUrl` in a fresh context with `cookies`, under the shot's origin guard, scrolls the
 *  first element `selector` names as CSS into view and answers its box's PNG; null with a reason when the
 *  page lands elsewhere or the element isn't there. */
crop(input: CropInput): Promise<{ png: Uint8Array | null; reason: string | null }>;
export interface CropInput { appUrl: AppUrl; route: string; viewport: ScreenViewport; dpr: number;
  cookies: readonly string[]; selector: string; signal: AbortSignal; }
```

Routes, builder-only: `GET /review-links/:id/notes`, `POST /review-links/:id/notes/sent`. A crop is a
`task_screens` row of kind `review` on the link's task, read by the route that reads any picture
(`GET /screens/:screenId`); `review_notes.crop_id` is its id.

## State tables (design, not a test list)

**Share, from the dialog to Ready.** "Mac first" is call 7.

| State | Event | Then |
| --- | --- | --- |
| Form | the dialog opens | `GET /review-share`: a refusal shows the yellow Alert with its fix's link and Make Link off; a link of the page still Creating opens Building instead |
| Form | Make Link; a refusal (the state moved) | 409: the Alert, the fields kept |
| Form | Make Link; the router can't take it | 502: one red line, the fields kept; no row |
| Form | Make Link; 202 | Building; the dialog follows the link by `review_link.changed` and `GET /review-links/:id` |
| Building | the generation's row moves | the steps follow `progress`: Copying until `review_sha` is set, Building until `built_at`, Starting until the generation is Live, then Checking |
| Building | the review commit waits on another page's turn | step 1 stays running and says "Waiting for <page>'s turn to end" |
| Building | Stop | `DELETE /review-links/:id`: the build is aborted as R2a's Revoke mid-build; the dialog closes |
| Building | the dialog is closed, or the window | nothing stops; the list shows the link; opening Share on the page shows Building again |
| Building | the link turns Failed | the running step turns red with `failure`; Try Again goes back to Form |
| Building | Revoke or End All from the list, expiry | the dialog says "This link was ended." and offers Done |
| Building | New Link from the list | one write: a new secret, address and epoch; the job rereads the row at its next step, so generation 1 is told with the new epoch; Ready shows the new address |
| Building | the daemon restarts | the job runs again from the row (R2a); the address is in the row, so Ready still shows it |
| Building | Disconnect | the link is ended on the Mac (R2a); the dialog says so |
| Building | the link turns Ready | Ready: `GET /review-links/:id/url`, Copy, the one sentence |
| Ready, Broken, Creating | New Link | one at a time per link, behind its ending steps: the write, `refresh()` (the door refuses the old epoch), `PUT /links/<label>` with the epoch and the new hash. The PUT failing is a 502 after the write |
| Ready, Broken, Creating | End Sessions | the same with the epoch alone |
| Ready, Broken, Creating | Extend | the write, `refresh()`, `PUT` with `expiresAt`, the expiry timer set again |
| Ready, Broken, Creating | a `PUT` is owed | sent again from the row (epoch, hash, expiry) at `start()`, at each `onRunning` and each minute while owed; a 404 ends the link on the Mac |
| Ended, Failed | any of the four, or the address | 409 "This link has ended." |
| any | End All | Revoke for each unended link, one at a time, as R2a's Revoke; an error on one doesn't stop the rest |
| any | End All or New Link while Disconnect runs | 409 "Busy" |
| Ready | the guest is lost for good, or its entry fails the door's schema | Broken (R2a), and one notice, keyed by the link, naming the page and the reason |

**A link's Feedback card.** "Open" is a note with no `closed_at`.

| State | Event | Then |
| --- | --- | --- |
| no open card | a note is applied (late or not) | in that write: the card is opened with one note; it notifies once |
| open | a note is applied | in that write: the card's title and count are rewritten in place; no `inbox.opened`, so no notification |
| open | Dismiss | one write: every open note of the link closed, the card resolved |
| open | Make Task | one write: a task in the Icebox whose description is `reviewNotesFence`, with the page's areas; every open note closed; the card resolved naming the task |
| open | `notesSent(ids)` | those of the link's open notes closed; the card resolved when none is left open, else recounted |
| open | `notesSent` naming a closed or unknown note, or sent twice (a second window, a retry) | those ids are passed over; it answers the link |
| open | the message posted but `notesSent` never arrives | the card stays open with notes already sent; the builder dismisses it (the cost of two calls) |
| open | Open in Workbench, then a later Send arrives | the card recounts; pressing it again adds only notes the draft lacks, by id |
| open | Open in Workbench, then the page is signed off, taken out, or its pass closes | the chips stay in that task's draft, unsent; the card stays open with Open in Workbench off ("The page is no longer open in the Workbench") and Make Task primary |
| open | a chip is dropped from the composer | the draft loses it; the note stays open on the card |
| open | the chips are sent | the desktop posts the message, then `notesSent` for the chips it carried; a failed message keeps the chips and calls nothing |
| open | the desktop restarts with chips in a draft | the draft keeps its words, not its chips; the card is still open |
| open | the link is revoked, expires or breaks | the card stays; a late note still recounts it |
| open | retention deletes the link and its notes | the card is resolved in that write |
| resolved | a note is applied | a new card, holding only the open notes |

**A note's crop.**

| State | Event | Then |
| --- | --- | --- |
| (applied) | the note has no pick, is late, or its link doesn't serve | `none` |
| (applied) | the note has a pick and its link serves | `pending`; `wake()` after the write |
| pending | its turn: the note's generation serves | the row's port, host and cookies are read again right before the load; the element is found: the PNG is kept as the task's picture (`keepScreen`), `taken`, `review_link.changed` |
| pending | the note's generation is gone and a live one serves | the same on the live one: `later` |
| pending | the page lands off the origin, fails, or the element isn't found | `none` |
| pending | the browser is still being fetched | waits for it, 60 s at most; then `none` |
| pending | the browser is off or refused | `none` |
| pending, loading | the link ends, breaks or loses its guest | the load's signal is aborted before `GuestPreview.end` returns; `none` |
| pending | the daemon restarts | `wake()` at start takes every Pending note up again |
| taken, later | Make Task | in the answer's write: each closed note's picture row is copied onto the new task |
| taken, later | retention deletes the link | the pictures stay the page task's, pruned as its other pictures are |

## Tracks and tasks

One integration branch, `feat/review-r2b`. Each task is a worktree off it, merged back when its checks pass.

| Track | Order             | Notes                                                              |
| ----- | ----------------- | ------------------------------------------------------------------ |
| A     | 1 → 3 → 5 → 6 → 9 | the contracts and rows, then the Mac: actions, the card, crops. 9 is last of all |
| B     | 2 → 4 → 7 → 8     | the door, the reviewer's side, then the builder's two screens      |

- **In parallel:** 1 with 2; 3 with 4; 5 and then 6 with 7.
- Task 3 starts once 1 is merged; 4 once 1 and 2 are; 5 once 3 is; 6 once 5 is; 7 once 3 is; 8 once 5, 6 and 7
  are.

**Files two tasks touch, and the order they merge in.**

| File                                                              | Tasks, in merge order | Note                                            |
| ----------------------------------------------------------------- | --------------------- | ----------------------------------------------- |
| `packages/db/src/schema.ts`, `packages/db/drizzle/`               | 1 → 9                 | 1 writes a provisional migration; 9 replaces that file only |
| `packages/contracts/src/review.ts` and generated files            | 1 only                | every schema above                              |
| `apps/daemon/src/review-links/links.ts`, `index.ts`, `AGENTS.md`  | 3 → 5 → 6             | 3 the actions; 5 the notes; 6 the abort at a link's end |
| `apps/daemon/src/review-links/mailbox.ts`                         | 5 → 6                 | 5 raises the card; 6 sets `pending` and wakes   |
| `apps/daemon/src/review-links/door-links.ts`                      | 2 only                | the adapter's two new fields                    |
| `apps/daemon/src/api/app.ts`, `screens/render-access.ts`, `screens/dev-ui-access.ts` | 3 → 5 → 6 | each adds its routes                         |
| `apps/daemon/src/daemon/start.ts`                                 | 2 → 5 → 6             | 2 `pickerFile`; 5 the answer hook; 6 the crops  |
| `apps/daemon/test/review-links.test.ts`                           | 3 → 5                 | each adds one test                              |
| `apps/daemon/src/review-door/door.test.ts`                        | 2 only                |                                                 |
| `apps/router/test/standin.ts`, `router.test.ts`                   | 4 only                |                                                 |
| `apps/desktop/src/views/workbench/pick-message.ts`                | 1 → 8                 | 1 moves the fence out; 8 adds the notes' message |
| `apps/desktop/src/views/inbox/inbox-card.tsx` and the kind's other switches | 1 → 8       | 1 adds a plain fallback so it compiles; 8 draws the card |
| `apps/desktop/src/daemon/review-link-queries.ts` (new)            | 7 → 8                 | 7 makes it; 8 adds the notes                    |
| `apps/desktop/e2e/workbench.spec.ts`                              | 7 → 8                 | 7 the dialog's refusal; 8 the card and the chips |
| `apps/desktop/src/picker/overlay.ts`, `AGENTS.md`                 | 4 only                |                                                 |
| `apps/desktop/src/views/settings/review-limit-recipes.ts` (new)   | 7 → 9                 | 7 writes the recipes; 9 runs each and fixes its words |
| `apps/daemon/src/review-links/feedback-card.ts`                   | 5 → 6                 | 6 adds the pictures to Make Task                |

1. `task-1.md` (Core, data): the contracts, the Feedback kind, the picture kind, the event, the fence in
   contracts, the two columns and a provisional migration. About 220 lines.
2. `task-2.md` (Core, an internet-facing check): the door adds the picker's tag, serves `picker.js` and sends
   the browser policy. About 230 lines.
3. `task-3.md` (Core, permissions): the kept address, the share check, New Link, End Sessions, Extend, End
   All, the event, the Broken notice. About 260 lines.
4. `task-4.md` (Core, an internet-facing check): the picker's browser build, the shell's channel and Select
   on Page, the Worker's two paths, the asleep check. About 380 lines.
5. `task-5.md` (Core, untrusted input and recovery): notes open and extend the Feedback card; Make Task,
   Dismiss, `notesSent`. About 240 lines.
6. `task-6.md` (Core, untrusted input): crops; settles unknown 12. About 200 lines.
7. `task-7.md` (Feature): Share for Review, the links list, Review Builds, Ways to Limit This. About 380 lines.
8. `task-8.md` (Feature): the Feedback card, Open in Workbench, the chips and the badge. About 260 lines.
9. `task-9.md` (Core, a migration): the migration, generated last; each recipe run under the sandbox; the
   docs and the spec's amendments; the live check by hand.
