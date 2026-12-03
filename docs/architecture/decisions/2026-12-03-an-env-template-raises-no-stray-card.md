# A .env template raises no stray card

- **Date:** 2026-12-03
- **Amends:** `2026-11-24-an-env-template-is-not-a-secret.md`

## Decision

The watcher's sensitive `.env` names are `.env` and `.env.*` but a template: a name that ends in `.example`,
`.sample`, `.template` or `.dist` (`.env.example`, `.env.local.sample`, `.env.dist`), compared case folded. A
write to a template raises no stray-write card, wherever it is and whether or not git ignores it. Every other
`.env.*` name stays sensitive, including one that only holds a template ending in the middle
(`.env.example.local`).

There is one list of template endings for the sandbox, commits and the watcher: `isEnvTemplateName`
(`apps/daemon/src/guard/paths.ts`). `isSecretFileName` and the watcher's `isEnvSecretName`
(`apps/daemon/src/watcher/strays.ts`) both read it, and the stray card's description uses the same test. `.dist`
joins the list, and that widens what agents may do: a checkout's `.env.dist` is treated as its `.env.example`
already is, so lanes and the gate can read it, the file-access judge's fast path reads it unasked, and chat can
commit it. An opened setup read and copied project definitions still close every `.env*` name.

## Why

A template holds placeholders and is committed so that everyone who clones the project can read it, so a
write to one can't change what runs or leak a secret. Carding it is noise. Overnight on 2026-12-03 Ampsio
raised three cards, each for `scratch/<run>/source/.env.example`: a copy of the committed `.env.example` that
the running lane made in its own gitignored scratch folder. A sensitive path is carded whatever the claims say,
so the lane holding the folder didn't keep the card away.

- **A watcher-only list** was turned down: two definitions of "template" drift, and the sandbox already had
  one.
- **Exempting only templates git tracks** was turned down: the scratch copies are ignored, and they are the
  cards that escaped.
- **Reusing `isSecretFileName` whole** was turned down for the watcher: it matches every `.env` prefix
  (`.envrc`, `.environment`), which would add cards the watcher has never raised.
- Cost if wrong: a builder who keeps real values in a file named like a template gets no card on a write to
  it. They can rename it to any other `.env.*` name.
