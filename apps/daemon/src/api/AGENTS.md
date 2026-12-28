# apps/daemon/src/api

- Saving a Linear key, selecting a connection and checking issues are the builder's, and an agent's read of
  `integrations/linear/reads` says only whether the project is connected. No reply includes the key.

- `src/api/` is typechecked by the desktop app too (it imports `AppType`). Code there must not import
  `node:*` modules or `@10db/db`; receive services through the `ApiServices` interface (passed in `ApiDeps`).
- `actions/` is the one table of what each route does and who may call it
  (`decisions/2026-12-25-agents-reach-every-action-but-four-groups.md`). A new route gets its entry in the same change:
  its area's file, with the schema it parses its body and query with. A schema only a route reads lives in
  `request-schemas.ts`, since the table can't import `app.ts`. A caller without the builder's answerer header is an
  agent, the window's own token included, so a test that stands for the window sends it (`test/api-client.ts`).
- An agent's call leaves a line in Activity (`agent-changes.ts`) in the words of the entry's `did`. An entry says `quiet`
  instead when the action leaves its own line naming the agent, or keeps nothing and changes nothing the builder would
  see later, such as reading a folder or opening an editor. A task's or a run's history shows a change without saying who
  made it, so that is no reason. A dry run leaves none, and is known by its answer's `dryRun: true`, never by the
  request.
- An `ask_first` entry needs its lines in `daemon/what-goes.ts`, one per thing or count (the type check asks for them),
  and nothing in its route: `ask-first.ts` holds every such route behind the code. The lines are read again on the second
  call, so they hold nothing that moves by itself, such as a time. A count that can't be read is left out, never guessed.
- A service that keeps words the builder can write takes who asked (`askedBy(c)`) and stores an agent's under its mark:
  a route that hands them on without it lets an agent speak as the builder.
- A project patch that changes the account, backup or a harness needs both `expectedAccountId` and
  `expectedFallbackAccountId` (`project-patch-route.ts`).
- `app-static.ts` serves the phone's app (`apps/desktop/dist-app/`, built by `pnpm --filter @10db/desktop
  build:app`) for `GET /app/*` on the share listener: a file the build made, else `app.html` for an address with no
  extension, with the CSP (no inline script, `connect-src` the request's own Host over `wss`). The bundle carries it
  as `app/` beside `daemon.mjs` (`scripts/build.ts`); a run from source reads the desktop's `dist-app/`
  (`resolveServedAppDir`). With no build the route answers 404. Text goes out gzipped; nothing between the daemon and
  the phone compresses it.
