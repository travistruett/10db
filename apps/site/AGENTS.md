# apps/site

The 10db.app website: one static page served by a Cloudflare Worker with static assets and no script
(`wrangler.jsonc`). Everything served is in `public/`.

- **`public/index.html` is the whole site**, hand-written HTML with its CSS and script inline: no build
  step, no framework. It commits to Selenized light; the product views inside it are Selenized dark, as
  the app ships. Its Factory, Inbox, Radar and other views are illustrative, not live data.
- **Headers** are in `public/_headers`. The CSP allows inline style and script (the page has both) and
  Google Fonts for Geist, plus Cloudflare Web Analytics, which the zone injects on its own (its
  cookieless beacon script and the endpoint it reports to). Nothing else comes from off the site; a new
  outside origin needs a line there.
- **Run it:** `pnpm --filter @10db/site dev` serves it at `http://localhost:8787` through wrangler's local
  runtime, headers included.
- **Deploy:** `.github/workflows/site.yml` runs `wrangler deploy` on every push to main, or by hand
  from the Actions tab. It reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the `site`
  environment, which deploys from main only (`.github/repo-settings.json`). With no token it deploys
  nothing and says so, so adding the token is what puts the site live. Apply `make github-settings`
  before adding the secrets: until it runs, the environment GitHub creates on the first run has no
  branch rule, and any branch's workflow could read them. Make the token from Cloudflare's "Edit
  Cloudflare Workers" template, scoped to the one account and the 10db.app zone (Workers Routes write
  on the zone is what a Custom Domain needs). It can edit every Worker in the account, the review
  router's included; only main's runs can read it. The Custom Domain (`10db.app`, in `wrangler.jsonc`) makes its own DNS record and certificate
  on the first deploy, and fails if the apex already has an A, AAAA or CNAME record.
- **Images:** `icon.png`, `apple-touch-icon.png` and `favicon.ico` are the app icon
  (`apps/desktop/src-tauri/icons/icon.png`) cropped to its tile; `og.png` is the hero at 1200×630.
  Retake `og.png` when the hero changes.
