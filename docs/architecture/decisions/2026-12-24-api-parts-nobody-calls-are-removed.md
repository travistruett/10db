# API parts nobody calls are removed, so the protocol is bumped to 21

- **Date:** 2026-12-24

## Decision

`PROTOCOL_VERSION` goes from 20 to 21. An audit read every caller (the desktop, the agent skill, the builder's MCP
server, the router and scripts) and removed what none of them uses:

- These routes: `POST /chats/:chatId/stop-waiting`, `GET /second-opinions/:id`, `PUT /shapes/:shapeId/model`,
  `POST /shapes/:shapeId/resume`, `PATCH /passes/:passId`, `GET /accounts/:accountId/signin`, `POST /personas`,
  `PATCH /personas/:personaId`, `GET /model-profiles`, `PATCH /model-profiles/:profileId`, `GET /judge/calls`
  (the page route stays), `GET /benchmarks/models`, `GET /tasks/:taskId/step-plan`, `GET /passes/:passId`,
  `PUT /settings/sessions` (the `PATCH` stays) and `POST /shapes/:shapeId/files` (a file goes through
  `POST /chats/:chatId/files`).
- Answer fields no reader takes, such as `github` on a project's integrations and `devUiOrigin` on `/health`.
- The `...Data` schemas of twelve events, which neither the writer nor a reader parsed. The events themselves stay.

A route or a field is added again when something calls it.

## Why

`packages/contracts/AGENTS.md` makes removing a field a protocol change: a UI built against 20 could read a field
that no longer arrives, so the handshake asks for the matching build instead.

An unused route is still an open door into the daemon, and every one is code, a service entry and a test to keep in step.
