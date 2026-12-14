# apps/daemon/src/push

Web Push to paired phones when a card needs the builder.

- `vapid-keys.ts`: the host's VAPID key pair, one secret (`<public>.<private>`, base64url: the Keychain refuses quotes) in the login Keychain (the daemon's service, account
  `web-push-vapid`). `ensure()` makes it on the first subscription or the first `GET /push/key`; `read()` never makes
  one, so the sender on a Mac nobody subscribed on touches no Keychain item. A new Mac makes its own; a phone
  holding a subscription made with another key is replaced when the app starts or This Device opens (`resyncPush`).
  Pairing does not subscribe: the switch does, and the app puts the browser's subscription again on every start.
- `push-service.ts` backs `GET /push/key`, `PUT /devices/me/push` and `DELETE /devices/me/push` (`PushRoutes` in
  `api/app.ts`, which the desktop typechecks, so the interface lives there and this module implements it). One
  subscription per endpoint (`upsertPushSubscription`); revoking a device deletes its own (`packages/db`).
- `push-sender.ts` listens on the daemon's own bus for `inbox.opened` and a triage that left the card with the
  builder. Permission prompts go at once; every other ordinary card waits four minutes, so a decision made quickly
  never buzzes the phone. The pending record is one validated app setting per Inbox id and holds its event kind,
  original due time and subscription/device identities. Restart keeps that deadline. At delivery the sender re-reads
  the card and subscriptions after Keychain access, excludes subscriptions added later or since revoked, consumes
  the record immediately before dispatch, and gives web-push a one-minute TTL. Stop cancels clocks and invalidates every async
  continuation, including subscription cleanup after a failed send. A 404 or 410 from the push service deletes the
  subscription; any other failure is logged by status only (never the endpoint) and the next card tries again. `send`
  is injected; the default is `web-push`.
- A question that comes back from the people it was sent to (`markReturned`, or a first `markAsked`) pushes at once: the
  `stakeholder_send.changed` event carries `returned: true` only on the write that sets `returnedAt`, so a return
  pushes once, a question asked on an already returned send adds none, and Keep Waiting followed by another return
  pushes again. `pushPayloadOfReturned` makes it: the same strict payload, with a headline that names who did not
  answer, the question's title (cut to 50 characters) and the task it holds up. A disagreement or a question asked
  back says that instead of "didn't answer". It is the one push that carries the card's own title, since naming the question is its point; the question had
  already gone to those people.
- **Except for that push, the payload is the card's kind, its task's headline (120 characters; the title the Board shows, from the
  workstream the card targets, or "A card needs you" for a card with no task) and its id, nothing else** (R9, spec
  §1): a lock screen is public, and a card's own title can be an agent's words. `PushPayload` is a strict object, and `push.test.ts` in contracts keeps a body, option or path
  out of it.
- **Endpoints are allowlisted** (`PUSH_SERVICE_HOSTS`, `isPushServiceEndpoint` in contracts): https on 443 at
  `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com` or `*.notify.windows.com`, no
  credentials in the URL. The daemon POSTs to whatever endpoint a device stores, and a paired device is not trusted
  with the Mac's network, so without the list it could aim the daemon at loopback or a private address (SSRF). The
  schema refuses a bad endpoint on the PUT (400) and the sender checks again before each send, deleting a row that
  got there another way.
- `web-push.d.ts` types the three exports used (the package ships none, and `@types/web-push` drags in a second
  `@types/node` the desktop's typecheck of `api/` then trips on).
