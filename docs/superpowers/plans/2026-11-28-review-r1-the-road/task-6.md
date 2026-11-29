# Task 6: the review shell's four screens, and their screenshots

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Feature. Track B, after task 3 is
merged. Runs beside tasks 4 and 7. About 450 lines. The look is yours: plain and working, cheap to change. The
builder sees it as screenshots before R2b builds on it.

**Files** (in `apps/router/src/shell/`; task 3 left placeholders): `shell.html`, `shell.css`, `client.ts`, split
into a few modules if `client.ts` passes about 200 lines. Nothing else in `apps/router/src/` changes: if the
Worker's side needs a change, it is a fix to task 3's file with its reason in your report. `apps/router/AGENTS.md`
gets the shell's notes.

**Calls:** the index's "The reviewer's side" table (`enter`, `state`, `notes`, `ticket`, `open`, the asleep
message); read it in the index. Types come from `@10db/contracts` by `import type` only, so zod never ships to
a reviewer's browser: the Worker validates, and the shell checks `v` and treats every value as text.

**Rules the shell holds.**

- No framework, no inline script, no `style=` attribute anywhere (the policy is `style-src 'self'`; R0 item 4).
  Every node is constructed and filled with `textContent`. Nothing is written to `localStorage`.
- The secret is read from the fragment and the fragment cleared (`history.replaceState`) before any request.
- The frame is `sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"`,
  with no `allow-top-navigation`. Its `src` is always `<the app's origin>/__10db/open?t=<ticket>` (in production
  `https://app-<label>.<domain>`).
- A `message` event counts only when its `source` is the frame's window and its `origin` the app's. In R1 the
  one message is `{ v, kind: 'asleep' }`; the picker's messages are R2b's.
- An answer with an unknown `v` shows "Reload this page to get the new version."

**The four screens.**

| Screen      | Shows                                                                                                          |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| Sign-in     | nothing to type when the link has no password (it enters at once). `password_required`: one Password field and **Open**. `wrong_password`: "That password isn't right. Try again in <n> s." No secret and no session: "Open the link you were sent." Ended: "This link has ended." |
| Notes       | the app in the frame; a side panel with the notes being written (a text box, **Add Note**, Remove), **Send to <builder's name>**, and each sent note with its status in §4.5's words ("Sent", "Arrived", "<Builder> is deciding", "Being worked on", "Done in version <n>", "Not doing this one", "Couldn't be delivered") and the builder's reply under it when there is one. A pill reads "Version <n>". One quiet line: "Live connections inside the app (WebSockets) aren't carried yet." |
| New version | `GET /__10db/state` every 30 s while the page is visible. A higher generation turns the pill into **New Version: Reload**; Reload asks for a ticket and loads the frame again. Notes being written are kept |
| Asleep      | in place of the frame: "<Builder>'s Mac is asleep. The preview is back when it is." The panel, its statuses and Send keep working. The frame is tried again every 30 s |

- A Send makes its `sendId` once (`crypto.randomUUID()`), keeps it until the router answers, and sends the same
  one again on a retry. A 429 shows the router's limit in words; the notes stay in the panel.
- At most 8 notes in the panel; a note's box stops at 4,000 characters.
- Accessibility and narrow widths are not work here unless they cost nothing.

**State-table rows:** none.

**Tests.** None: no component test, and the reviewer's flow gets its e2e in R2b, when a link can be made.

**Run it before it is reviewed.** Start the stand-in (`node apps/router/scripts/standin.ts`) with a tunnel handler
that serves one static page as the app, make an install and a link through the control API, and open the link in
a browser. The stand-in's `DOMAIN` is `review.localhost`, so the hosts are `<label>.review.localhost:<port>` and
`app-<label>.review.localhost:<port>`: one site, as in production (`<label>.localhost` and `app-<label>.localhost`
would be two sites, and the `SameSite=Strict` cookie wouldn't flow). Chromium resolves them to loopback and
treats them as secure over `http`, so the `__Host-` cookies set. The shell never writes `https://` or a host
itself: the Worker gives it the app's origin (in `state`, or a `data-` attribute of the page). Click through all four
screens: enter with and without a password, add and send a note, raise the generation with
`PUT /links/<label>`, and make the tunnel handler answer 502 for the asleep screen.

**Screenshots.** Four PNGs at 1280×800, one a screen, saved in your scratch folder (the `screens` skill, or
Playwright from `apps/desktop`'s install; the script that takes them stays in scratch). List their paths in your
report: the coordinator passes them to the builder.

**Until this lands,** the router serves task 3's placeholder page.

**Spec:** "2.2 The review shell"; "3.2 Open, select and send" (Open; Write and Send); "3.5 Rebuild and
generations" (its last bullet); "4.5 Statuses" (the "Mark reads" column); "4.6 The Mac asleep or off"; "R0 and the
first unattended run" (Mock-ups).
