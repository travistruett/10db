# apps/site

The 10db.app website: static pages served by a Cloudflare Worker with static assets and no script
(`wrangler.jsonc`). Everything served is in `public/`.

- **`public/index.html` is the home page**, hand-written HTML with its script and its own CSS inline: no build
  step, no framework. It commits to Selenized light; the product views inside it are Selenized dark, as
  the app ships. Its Factory, Inbox, Radar and other views are illustrative, not live data. The headline
  stays in Geist alone: setting its words in `/why`'s serif and mono was tried and doesn't work.
- **`public/guide.html` is `/guide`**, the Field Guide: a vendor-neutral explainer of the AI coding
  stack, linked from every page's nav. Its tokens, base, header and footer are
  `public/site.css`, which all three pages link. Its product names are dated ("Updated December 2026"): the field renames
  and retires tools often, so check each name against its vendor's own page when you change it.
  Its diagrams work without script; one inline script at the end adds the interactive parts
  (stack presets, the confidence bar, the context turns, the MCP plug-in, the section rail), and
  their controls hide until it runs (`html.js`). Numbers in them are illustrative and say so.
- **`public/why.html` is `/why`**, Travis's own account of why 10db exists, in the first person,
  linked from every page's nav. Below the story it splits in two: product in Instrument Serif on dotted
  paper, engineering in Geist Mono on the app's dark grid. In each point the struck line is how the work
  went before and the heading is the belief; the badge names the feature it became, so a renamed or removed
  feature changes here too. It links the same `site.css`. `travis.webp` is the hedcut portrait on it,
  recoloured to the site's ink and paper.
- **Search and AI crawlers** read `robots.txt` (every crawler welcome, AI training included), `sitemap.xml` and
  `llms.txt`, all written by hand: a new page goes in the sitemap and `llms.txt`. The home page's title,
  description and JSON-LD say in plain words that 10db is a Mac app that runs AI coding agents, because the
  headline doesn't; its social card keeps the headline. 10db is harness agnostic: the site never defines it by the
  harnesses it has today, and names a harness as built only once it is. What 10db runs on and needs is stated
  there, in `llms.txt` and in the README, so a change to one changes all three. The guide's JSON-LD `dateModified`
  moves with its "Updated" line. No rating goes in the JSON-LD until real ones exist.
- **Headers** are in `public/_headers`. The CSP allows inline style and script (the page has both) and
  Google Fonts for Geist, plus Cloudflare Web Analytics, which the zone injects on its own (its
  cookieless beacon script and the endpoint it reports to) and YouTube's player, which only the home page's
  "tayne" terminal tab loads, on a click. Nothing else comes from off the site; a new outside origin needs a
  line there.
- **`/download`** is a redirect in `public/_redirects` to the latest GitHub release's `10db.dmg`, the one name
  every release uses (`.github/workflows/release.yml`). Every download button links to `/download`.
- **`www.10db.app`** answers every address with a permanent redirect to the same path and query on `10db.app`. It
  is its own Worker (`www/`), so the site's stays without a script, and the same workflow deploys it.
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
