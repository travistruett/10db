# Setting up a review router

**Status:** built for R1 of `~/Agents/notes/10db/specs/2026-11-28-10db-review-loop-design.md`: the router, the
tunnel, the door and Settings › Remote Access › Review Links (Set Up Review Links, Test, Disconnect). Links are
made in a Workbench page's Share for Review (R2a and R2b). The design is
`docs/architecture/decisions/2026-11-28-reviewers-reach-a-preview-through-a-router-on-cloudflare-and-a-door-that-takes-only-signed-requests.md`;
what it trusts and what it doesn't is in `docs/security.md` ("Review links"), in full in
`docs/architecture/03-trust-boundaries.md` §4.15.

A review router lets someone outside your network open a preview of your work from one link. It is a
Cloudflare Worker you deploy to your own Cloudflare account, on a domain you own. Your Mac dials out to it
through a sandboxed `cloudflared`; no port on your Mac or your network is opened. It takes about 20 minutes,
most of it waiting for the domain.

## 1. A Cloudflare account used for nothing else

Make a new Cloudflare account (or ask Cloudflare for a second one under your login) and put nothing else in it:
not your product's domain, not another project's Workers or tunnels.

Why: the router holds a Cloudflare API token that can edit tunnels, and a token that can edit tunnels can edit
**every** tunnel in its account. Kept alone, the worst a stolen router token can do is reach your own review
previews.

## 2. The preview domain

Buy a domain for previews only into that account (Domain Registration › Register Domains), for example
`yourname-review.page`. It must not be a domain your product uses: a reviewer's browser treats the router's
pages and your app's preview as one site, so its cookies must not be your product's.

Wait until the zone shows **Active**. The free plan is enough (step 6).

Then open **Workers & Pages** once. That makes the account's `workers.dev` subdomain, which Cloudflare needs
before it takes any Worker, though the router never serves on it; without it the deploy stops with "You need
a workers.dev subdomain" (code 10063).

## 3. The deploy token

This token is for the deploy script only. Make it at **My Profile › API Tokens › Create Token › Custom token**,
with **two policies**:

| Policy                          | Resources                      | Permissions                                    |
| ------------------------------- | ------------------------------ | ---------------------------------------------- |
| Account resources › the account | the review account             | Workers Scripts: Edit; Cloudflare Tunnel: Edit |
| Zone resources › the zone       | the preview zone, and no other | Zone: Read; DNS: Edit; Workers Routes: Edit    |

Workers Scripts and Cloudflare Tunnel are **account** permissions: they have to be in the account policy. A
zone-scoped policy lists them too and silently leaves them out, and the deploy then fails with "No access" at
the upload. Give it no other permission; in particular not Account API Tokens, which nothing in 10db needs.

Store it in your login Keychain, where the deploy script reads it. Paste it when asked; it stays out of your
shell history:

```sh
security add-generic-password -U -s cloudflare-review -a api-token -w
```

## 4. The narrow token for the router (make it before the deploy)

The Worker keeps its own token, which it uses only to make and delete each Mac's tunnel and its DNS name. A second,
narrower token means that if the Worker's ever leaked, it could touch your review links and nothing else. The deploy
token can also change the Workers in the account.

[Open Cloudflare's form with both permissions filled in](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22argotunnel%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22dns%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=10db%20review%20link%20service).
**It opens for every account and every domain you have, so narrow both before you press Create token:** choose Edit on
each policy, and pick the review account and the preview zone. It should then say exactly this (Cloudflare writes Edit
as "Write" in the summary):

| Policy                          | Resources                      | Permissions             |
| ------------------------------- | ------------------------------ | ----------------------- |
| Account resources › the account | the review account             | Cloudflare Tunnel: Edit |
| Zone resources › the zone       | the preview zone, and no other | DNS: Edit               |

No Workers Routes, no Workers Scripts, no Account API Tokens. Leave it without an end date: once it ends, no Mac can
connect or disconnect until you make another.

Cloudflare shows the token once. Copy it, run this, and paste it when asked, so it stays out of your shell history:

```sh
security add-generic-password -U -s cloudflare-review -a router-token -w
```

Never give the router the deploy token. With no `router-token` stored, a redeploy leaves the router the token it has.
Only a first deploy falls back to the deploy token, and says so; Test then warns about it until you store the narrow one
and deploy again.

## 5. Deploy, connect and test

From a checkout of 10db, with `pnpm install` done:

```sh
node apps/router/scripts/deploy.ts --account <account id> --domain <preview domain>
```

The account id is on the account's home page (⋯ › Copy account ID). The script:

- makes the two DNS records the Worker answers on, `*` and `control`, as proxied `AAAA 100::` (an address that
  goes nowhere: Cloudflare answers every request itself), when they are missing;
- builds the review shell and deploys the Worker `10db-review-router` with one route, `*.<domain>/*`;
- makes its three keys (`LABEL_KEY`, `SESSION_KEY`, `SETUP_KEY`) the first time and keeps them after, and sets
  the Worker's Cloudflare token (the narrow one);
- prints the **setup key** once, then the router's address, `https://control.<domain>`.

You can let the setup key go: 10db puts a new one on the router each time it sets a Mac up. Running the script again
redeploys and keeps the keys; it prints no setup key then.

In 10db, open **Settings › Remote Access › Review Links** and press **Set Up Review Links**, then **Connect
Cloudflare**. Tick the account the router is in, press **Review permissions**, then **Authorize**. 10db finds the
router, connects this Mac and tests it. The Mac gets its own tunnel and keeps its three secrets (the control token, the tunnel's
token and the door key) in the login Keychain under `10db`. The sign-in works only in the 10db
window on the Mac itself, since Cloudflare comes back to that Mac. Test, Disconnect and connecting with an address and a
setup key work from a paired phone or another Mac's window too.

To connect without signing in, such as to a router someone else runs, choose **I have an address and a setup key** in
the same window. The key is the one the script printed, until someone sets a Mac up by signing in, which replaces it.

**Test**, under the card's Details, checks the road again at any time. It starts the tunnel, sends one signed request from the router through it to the door,
and stops the tunnel again. What it can say:

| Test says                                                                                     | What it means and what to do                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Your link service didn't answer                                                               | The address is wrong or the Worker isn't deployed. Check the address; run the deploy again                                                                                                                                                 |
| Your link service doesn't know this Mac any more                                              | The router lost this Mac's install (a `LABEL_KEY` rotation, or the install was deleted). Disconnect, then set up again                                                                                                                     |
| The test link got no answer from this Mac in 20 seconds                                       | `cloudflared` didn't connect or the door didn't answer. Test again; if it repeats, the daemon's log names the reason                                                                                                                       |
| Cloudflare hasn't reached this Mac yet                                                        | Right after Connect, Cloudflare can answer the tunnel's new name with a fast 522 for up to five minutes. The setup's own test waits that long. Test waits one minute, and says this if it still sees only 522. Test again in a few minutes |
| The test link was refused                                                                     | The door key at the router isn't this Mac's. Disconnect, then set up again                                                                                                                                                                 |
| The password check ran over the free plan's CPU limit                                         | Cloudflare held the 10 ms limit (error 1102); see step 6                                                                                                                                                                                   |
| Your link service's clock and this Mac's are N seconds apart                                  | A signature is good for 60 s; set the Mac's clock to set automatically                                                                                                                                                                     |
| One thing to tighten: the Cloudflare token your link service uses can do more than links need | The Worker holds the deploy token (or another wide one): store `router-token` (step 4) and deploy again                                                                                                                                    |
| Your link service's Cloudflare token lacks …                                                  | The Worker's token is missing the named policy; fix the narrow token and deploy again                                                                                                                                                      |

**Disconnect** deletes this Mac's tunnel and its DNS name at Cloudflare and removes the three Keychain items.
When the router couldn't be told, it says what was left; step 8 removes it.

### When 10db says reviewers still see an older page

The page a reviewer opens is served by the router, so a change to it reaches reviewers only when the router is
deployed again; updating 10db does not do it. Each time you open the Review Links card, 10db asks the router
which build it runs and compares it with the one 10db was built with. While the router's is older the card says so.
Links keep working.

If this repository deploys the router from GitHub (below), the line clears by itself a few minutes after a change
merges. If it stays, the last `review-router` run failed or was skipped: read it, then run it again with
`gh workflow run review-router.yml`. Otherwise bring your checkout of 10db up to date on `main` and run the same
command as above:

```sh
node apps/router/scripts/deploy.ts --account <account id> --domain <preview domain>
```

It keeps the keys, every link and every connected Mac. Open the card again and the line is gone. A router deployed
before it could say its build always counts as older, so the line shows until the next deploy. A router deployed
from a newer checkout than your 10db is not called older, and one that can't be reached says nothing here: Test does.

### Redeploying for R2b (the coordinator's step)

R2b changes the Worker: the shell takes the picker's messages, and the Worker's path serves what the picker
needs. A Worker deployed before R2b keeps working for a link without the picker, but Select on Page does nothing
on it. Redeploy with the same command as above, after updating 10db on the Mac (a newer Worker tells the door's
own refusal from the app's by a mark an older door doesn't add). The keys are kept, no setup key is printed, and
the deploy token is the one in step 3.

### Deploying from GitHub

`.github/workflows/review-router.yml` redeploys the router whenever a push to `main` changes it. It needs the router
deployed once from a Mac, as above, and three secrets in the repository's `review` environment. Run
`make github-settings` first: it makes that environment and lets only `main` use it. Then copy the deploy token from
your Keychain, so it never shows on the screen or in your shell history:

```sh
security find-generic-password -s cloudflare-review -a api-token -w | tr -d '\n' | gh secret set CLOUDFLARE_API_TOKEN --env review
```

```sh
gh secret set CLOUDFLARE_ACCOUNT_ID --env review --body <account id>
```

```sh
gh secret set REVIEW_DOMAIN --env review --body <preview domain>
```

Then run the workflow once by hand (`gh workflow run review-router.yml`): from there a push deploys only what changed
since. Give the deploy token a far end date or none: when it ends, the workflow fails until you store another. Never store the
router's narrow token there. These runs keep every key and print none; `--rotate` stays on the Mac.

## 6. The free plan

Cloudflare's free plan carries the router: 100,000 Worker requests a day, and every page and file a reviewer
loads is one. Its limit of 10 ms of CPU a request is the one that matters: a link's password check
(PBKDF2-SHA-256 at 100,000 iterations) takes 17 to 21 ms of CPU. Cloudflare answered every one when this was
measured, as it tolerates short bursts over the limit today. If it stops, sign-ins with a password fail with
error 1102, Test says so, and the Workers Paid plan ($5 a month) removes the limit.

## 7. Rotating

As R1 offers it:

- **This Mac's secrets:** Disconnect, then Connect This Mac. That makes a new control token, tunnel token and
  door key at once.
- **Sign every reviewer out:** `deploy.ts … --rotate SESSION_KEY`.
- **A new setup key:** `deploy.ts … --rotate SETUP_KEY` prints it; the old one stops working. Connected Macs
  are not affected.
- **Everything:** `deploy.ts … --rotate LABEL_KEY` ends every link and every Mac's connection, and the script
  says so before it does it. Each Mac then disconnects and connects again.
- Rotating the door key alone (Rotate Door Key) is not built yet; Disconnect and Connect This Mac does it.

## 8. Cleaning up by hand

A Connect that failed half-way, or a Disconnect the router couldn't be told about, can leave a tunnel and its
DNS name in the account. 10db says which (`t-<install>.<domain>`). To remove them:

1. **Networking › Tunnels**: find the tunnel named `10db-<install>`. If it shows connections, quit 10db (or
   Disconnect) first, then open the tunnel and delete it; Cloudflare asks to clear its connections when any
   are left.
2. **DNS › Records** of the preview zone: delete the `CNAME` named `t-<install>`, whose comment is
   `10db review install <install>`.

Leave the `*` and `control` records and the Worker: they are the router. An install the router still lists
with no tunnel does nothing; the next Connect This Mac makes a fresh one.

## Removing the router

Disconnect every Mac first. Then delete the Worker `10db-review-router` (Workers & Pages), its route, the `*`
and `control` records, and both tokens (My Profile › API Tokens), and remove them from the Keychain:

```sh
security delete-generic-password -s cloudflare-review -a api-token
security delete-generic-password -s cloudflare-review -a router-token
```
