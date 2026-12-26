# A paired device connects review links and keeps the Mac awake

- **Date:** 2026-12-26
- **Amends:** `decisions/2026-12-26-the-phone-does-what-the-window-does.md`, for the routes it left to this Mac;
  `decisions/2026-12-01-the-agent-skill-has-its-own-token.md`, for which routes refuse everything but the window

## Decision

Four of the nine routes that took only the window on this Mac now take a paired device too: the phone, or another
Mac's window (`apps/daemon/src/api/app.ts`).

| Route                                                                              | Who may        | Why                                                                             |
| ---------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------- |
| `PUT /sharing/stay-reachable`                                                      | window, device | It only keeps this Mac awake while sharing is on                                |
| `POST /review-router/connect`, `POST /review-router/test`, `DELETE /review-router` | window, device | Less than a device can do already                                               |
| `GET`, `POST`, `DELETE /review-router/setup`                                       | window         | Cloudflare sends the browser back to `127.0.0.1`, which on a phone is the phone |
| `POST /sharing/certificate`, `POST /sharing/connect`                               | window         | A device that reaches this Mac has both working                                 |

- Every other credential is refused as before: an agent (the skill's token, or the window's or a device's without the
  builder's header), an MCP session, the dev UI and a screen being drawn (`api/request-path.test.ts`).
- A paired device's Settings › Remote Access shows what it can change. It never shows a control the daemon would refuse,
  and says where the Cloudflare sign-in is done. It has no Stop Sharing and no port: the daemon would take them, and they
  would cut that device off.
- Open at Login is the login item of the Mac a window runs on, so a window showing another Mac doesn't show it.

**What this gives whoever holds a lost, unlocked phone.** That phone could already turn on Full access in a session and
run any command on the Mac, pair another device, and make review links. It can now also:

- connect the Mac to a router of their own, when none is connected or after disconnecting the builder's. Links made after
  that go through it, so it sees those previews and can send notes for them. It gets no 10db token and no way to the Mac
  but the door (`03-trust-boundaries.md` §4.15);
- have the daemon ask an address of their choosing whether it is a router (`https` anywhere, or `http` on this Mac), and,
  if it answers as one, fetch the pinned `cloudflared` and run it in its sandbox on a tunnel of theirs;
- disconnect the builder's router, which ends every review link. Connecting again takes the Mac, or the setup key;
- keep the Mac awake while sharing is on, or let it sleep, when no device reaches it.

**Revoking the phone doesn't undo any of it.** A router it connected, a link it made and a device it paired all stay.
The card names the
router without opening Details, and Revoke's confirm and `docs/security.md` say to look at the three. What it
ran in a session with Full access is not on any list, as before. A Connect still
running when its device is revoked finishes, as a link being made does; it isn't checked again before it is saved.

## Why

The phone is the builder's main way into 10db, and each of these was refused only because it was written for the window.
A guard on the weaker act protects nothing while the stronger one, a session with Full access, is open to the same token.

Turned down:

- **Finishing the Cloudflare sign-in on the phone by pasting its address back.** It would be safe: the code is no use
  without the verifier the daemon holds. But the builder would have to trust a page that says it can't be reached and copy
  its address, for a step done once.
- **A return page on 10db.app** that passes the sign-in on to the Mac's tailnet name. It needs another address registered
  with Cloudflare for 10db's client, and puts a public page in the road of a sign-in.
- **Asking for the phone's unlock again before these.** Worth it only if the stronger acts asked too.
