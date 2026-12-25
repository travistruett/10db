# The agent skill reaches only the routes it names

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-12-01-the-agent-skill-has-its-own-token.md`
- **Amended by:** `decisions/2026-12-25-the-windows-token-is-never-on-the-disk.md`, for the routes the builder MCP's tools stand for

## Decision

The 10db-task skill's token is refused every route on the main listener except the ones its commands call.

- **The allowlist.** `AGENT_SKILL_ALLOWED` in `apps/daemon/src/api/agent-skill-access.ts` names each route the
  skill's commands call (`packages/agent-skill/src/commands.ts` and the command files beside it), keyed
  `<METHOD> <path as registered>` and valued with the command that calls it. A request with the skill's token is
  let through only when every route Hono matched for it, the global middleware aside, is named there; a request
  only the middleware matched is refused too. A refusal is 403 with `AGENT_SKILL_REFUSAL`. This replaces the amended
  record's table of refused builder-side routes, which let through any route it did not name.
- **Every route classified.** `AGENT_SKILL_REFUSED` in `apps/daemon/src/api/agent-skill-refused.ts` names every
  other route the daemon serves. `apps/daemon/src/api/render-reads.test.ts` fails while a served route is in
  neither list, in both, or a name in either is no longer served, so a new route is refused to the skill until
  someone decides about it.
- **A project's settings.** `PATCH /projects/:projectId` is allowed for the `hazards` command, and takes only
  `AGENT_SKILL_PROJECT_FIELDS` (`hazards`) from the skill's token: a patch naming any other field answers 403 before
  anything is written. A hazard's `commands` are prefixes the claim guard compares a lane's command against, never
  commands 10db runs, though `ProjectPatch` describes the field as "commands included". Every other field (the gate,
  the app's commands and URLs, the dev login, the sandbox options, the review build commands, the account) decides
  what 10db runs or how, so it is the builder's, in Settings.
- **Account commands dropped.** The skill's `resave-account` and `account-settings` commands patched an account;
  `SKILL.md` never named them. `PATCH /accounts/:accountId` is refused, and the commands are removed.
- **Knowledge.** The skill lists, records and supersedes decisions and principles. Withdrawing and retiring a
  record, reading its provenance, and listing, accepting or rejecting a proposal are refused: they are the
  builder's, in the Knowledge view, the Inbox, or the 10db-builder MCP. `docs/knowledge-api.md` marks them.
- **The review router's status.** `GET /review-router` is refused; no command reads it. The amended record let the
  skill read it.

Unchanged: the window's token, a paired device's, the dev UI's and a screen's render token are judged as before,
and `/health` and `/mcp` pass this check as they pass the other tokens' allowances (`OPEN_PATHS` in
`apps/daemon/src/api/app.ts`).

## Why

A security review found the refused table fail-open: the auth matrix passes the skill's token on the whole API
route class, so every route added after the table was written reached the skill. Among the routes it never named
were the ones that set a project's commands, app address, dev login and sandbox options, which decide what 10db
runs. An allowlist keeps a new route closed until it is named, and the classification test makes naming it part of
adding it.

The skill's commands are a short, known list, so allowing by name costs one line per command's route. A command
that calls a new route adds it in the same pull request (`packages/agent-skill/AGENTS.md`), and the daemon's
real-API test of the skill (`apps/daemon/test/agent-skill-api.test.ts`) fails when a command's route is left out.

Turned down:

- Refusing by path prefix (`/settings/*`, `/sharing/*`). A prefix opens every route outside it, so a new route
  under a new prefix opens silently: the fault this record closes.
- Allowing the knowledge routes `docs/knowledge-api.md` documents for scripts. Retire, withdraw and a proposal's
  verdict are the builder's calls, and the skill's commands don't make them; a script that did would act as the
  builder with a credential that is an agent's.
- A separate route for adding hazards. It would change the skill's API for a limit the existing route can enforce
  on the parsed patch.

Not closed here: the daemon takes the skill's hazards as a whole list, so add-only is the skill's own rule
(`mergeHazards`), not the daemon's.
