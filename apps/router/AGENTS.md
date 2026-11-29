# apps/router

The review router: a Cloudflare Worker and one SQLite-backed Durable Object per install (`Install`), the only
part of the review loop that runs off the Mac. Spec: `docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`
§2.1 and §2.2.

- It parses every body, the door's signature and the shell's calls with `@10db/contracts`'s `review.ts`, the
  schemas the door and the daemon use too. It imports nothing from Node.
- `wrangler.jsonc` has no route, no Custom Domain and no `global_fetch_strictly_public` flag. The deploy
  script adds the one route, `*.<DOMAIN>/*`, and fills the empty variables; the four secrets (`LABEL_KEY`,
  `SESSION_KEY`, `SETUP_KEY`, `CF_API_TOKEN`) are set with `wrangler secret`, never in a file. The
  compatibility date stays at 2024-11-11 or later, where `cache: 'no-store'` on a fetch works.
- `wrangler`, `miniflare` and `workerd` are pinned together: `miniflare` at the version this `wrangler`
  depends on, so one `workerd` runs in `wrangler dev` and in the tests. `workerd`'s install script is allowed
  in `pnpm-workspace.yaml`.
- Tests run the Worker under miniflare and never reach Cloudflare: the Cloudflare API is an injected fetch.
- Built: a Worker that answers "This link has ended" (410) to every request, and an empty `Install`. The
  control API and the reviewer's side are designed (spec §2.1, §2.2).
