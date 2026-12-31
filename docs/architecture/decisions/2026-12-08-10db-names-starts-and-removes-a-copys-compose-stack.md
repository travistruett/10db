# 10db names, starts and removes a copy's compose stack

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-12-08-a-committed-10db-json-names-a-projects-actions-and-wins-over-settings.md`
- **Amended by:** `decisions/2026-12-31-a-made-copys-own-stack-goes-without-a-profile-too.md`, when a copy with no profile has its stack removed

## Decision

**Built: the profile, the commands built from it, and the variable. Designed, not built: the port check, the health probe, run records and removal. `copyStartCommand` already returns the profile's start for a project that has one.**

- **`10db.json` gains an optional `copy` section** (strict, like the rest): `compose` (`files`, an optional
  `envFile`, the `web` service and container port, and up to four `health` paths), `prepare`, `signIn` (an
  action and the service it runs in) and a required `teardown`. A path is relative, stays inside the folder
  and holds no whitespace, quote, `$`, backtick or backslash; a service name is `[a-zA-Z0-9][a-zA-Z0-9_.-]*`.
- **A profile makes copies run the app** and its `teardown` is the copy's teardown, ahead of an `actions`
  teardown and Settings.
- **10db builds the commands, the project writes none.** Start is the `prepare` command, then
  `docker compose -p "$TENDB_COMPOSE_PROJECT" --project-directory "$PWD" [--env-file …] -f … up -d
  --remove-orphans`. Sign-in is `compose exec -T` on the named service, told the app URL, copy id, name,
  place and port. Only a copy reads the profile; the folder's own start and sign-in commands are unchanged.
- **The stack is named `TENDB_COMPOSE_PROJECT`**, the copy's readable name (else `10db-<copy id>`). Every
  command in a copy is told it, and it is unset outside one. 10db never sets `COMPOSE_PROJECT_NAME`, so a
  project's own one-off `compose run` keeps joining its shared stack. The start refuses to run without the
  variable, and so does the sign-in, so neither can name the builder's stack. A health path starts with one `/`, never `//` or a backslash, so a probe cannot leave the copy's app.

## Why

The glue each project wrote (a port probe, a retry loop, a health curl, a fixed `container_name`, a
`docker exec` on a fixed name) broke whenever 10db changed and could take over the builder's shared stack.
Naming the stack per copy makes two copies distinct and lets 10db find and remove a stack by Docker's labels
instead of by a name the project guesses. Setting `COMPOSE_PROJECT_NAME` was turned down because it would
move every `compose` call in a copy, one-offs included, off the stack they must join. The refusal message
holds no apostrophe: inside `${VAR:?word}` in double quotes, one makes macOS's `sh` fail to parse the line.
