# apps/daemon/src/api

- The project's `integrations/linear/reads` routes are for builder clients. Saving a key or selecting
  a connection and checking issues require the builder header. No reply includes the key.

- `POST /tasks/:taskId/thread` accepts repeated `reviewNoteId` parts and, with notes, `redo=true`.
  A stale selection conflicts as a whole. Conversation and ordinary task messages are unchanged.

- `src/api/` is typechecked by the desktop app too (it imports `AppType`). Code there must not import
  `node:*` modules or `@10db/db`; receive services through the `ApiServices` interface (passed in `ApiDeps`).
- The skill's token reaches only the routes in `AGENT_SKILL_ALLOWED` (`agent-skill-access.ts`). A new route goes
  there, naming the skill command that calls it, or into `AGENT_SKILL_REFUSED` (`agent-skill-refused.ts`);
  `render-reads.test.ts` fails while it is in neither. `PATCH /projects/:projectId` takes only
  `AGENT_SKILL_PROJECT_FIELDS` from the skill, and a patch that changes the account, backup or a harness needs both
  `expectedAccountId` and `expectedFallbackAccountId` (`project-patch-route.ts`).
- `app-static.ts` serves the phone's app (`apps/desktop/dist-app/`, built by `pnpm --filter @10db/desktop
  build:app`) for `GET /app/*` on the share listener: a file the build made, else `app.html` for an address with no
  extension, with the CSP (no inline script, `connect-src` the request's own Host over `wss`). The bundle carries it
  as `app/` beside `daemon.mjs` (`scripts/build.ts`); a run from source reads the desktop's `dist-app/`
  (`resolveServedAppDir`). With no build the route answers 404.
