# The review router deploys itself from main, with its deploy token kept in GitHub

- **Date:** 2026-12-31
- **Amends:** `decisions/2026-11-28-reviewers-reach-a-preview-through-a-router-on-cloudflare-and-a-door-that-takes-only-signed-requests.md`, for the deploy token, which is no longer removed after each deploy

## Decision

- `.github/workflows/review-router.yml` deploys `apps/router` when a push to `main` changes the router, the contracts
  it bundles or the lockfile, and on a manual run. It compares with the last run that succeeded, so a cancelled
  run or a failed deploy is made up by the next push.
- The deploy token, the account id and the preview domain are secrets of the `review` environment, which only
  `main` can deploy from. A fork has none, so its runs deploy nothing and say so.
- The workflow runs `deploy.ts --update`, which sends the Worker's code, route and addresses again. It makes, prints
  and changes no key, and refuses a router that lacks one. The first deploy and every rotation stay on a Mac.
- The router's own narrow token never goes to GitHub.
- After a deploy the script asks the control host for an answer, and the run fails if none comes.

## Why

A change to the reviewer's page merged on 2026-12-31 and reached nobody until someone deployed it by hand. The deploy
token was revoked after each deploy, so every deploy began with a new token made in Cloudflare's form.

What it costs: the token now lives in GitHub, and whatever merges to `main` is live for reviewers at once. The token can
change the Workers and tunnels of the review account and the preview zone's DNS. That account holds nothing else,
and `10db.app` has deployed the same way since `.github/workflows/site.yml`.

Turned down:

- **Terraform for the token:** it needs a stronger token that can make tokens, and keeps the one it makes as plain text in
  its state.
- **A deploy on every push, as `site.yml` does:** each one restarts the router's Durable Objects under whoever is
  reviewing, and about two pushes in three leave the router alone.
- **A deploy only by hand, with the token kept on the Mac:** it still waits for someone to remember.
