# Settings that widen what agents may do are builder-only

- **Date:** 2026-12-03
- **Amends:** `decisions/2026-12-01-the-builder-can-delegate-card-kinds-to-a-coordinating-agent.md` (its
  builder-only gate on `PUT /settings/inbox-delegation` becomes one case of this rule)

## Decision

A setting that lets agents do more is changed only by a call the builder makes: the window's token or a paired
device's, sent with `x-10db-answerer: builder` (`answererOfRequest` in `apps/daemon/src/api/answerer.ts`). Any
other call gets 403 with one refusal, `BUILDER_ONLY_SETTING_REFUSAL`. That covers the UI token without the header,
the UI token saying `agent`, and the 10db-task skill's token whatever it sends.

`apps/daemon/src/api/builder-only-settings.ts` is the one place that names them:

- `BUILDER_ONLY_SETTINGS`: whole routes, keyed `<METHOD> <path as registered>`. These are lane permissions (auto
  mode), Inbox delegation, the trust switches, the 10db-task skill switch, approving the builder's own MCP servers
  and starting an MCP sign-in, connecting a service, a project's trust overrides, its own MCP servers and its live
  systems, answering or changing a standing approval, allowing a network host, `PATCH /chats/:chatId` (a chat's
  full access) and running an unattended run's skipped calls. The guard middleware checks them against every
  route Hono matched, as it does for the skill's allowlist.
- `BUILDER_ONLY_PROJECT_FIELDS`: `allowedCommands`, `sandboxLoopback` (Allow localhost) and `sandboxDocker`, checked
  on `PATCH /projects/:projectId` after the skill's own check, so the skill still gets its refusal and its
  hazards patch stays open.
- `BUILDER_ONLY_JUDGE_DECISIONS`: `crosses_limit` and `crosses_limit_second`, checked on `PATCH /judge` before the
  patch is applied. Changing how the limits judge decides (its model or its floor) is the builder's. Lowering the
  floor turns "unclear" answers into "allow".

A route, project field or judge decision added later that lets agents do more is named in that file in the same
change. `apps/daemon/src/api/app.test.ts` sends every listed route each kind of caller, and a key that stops
matching a served route fails it.

How the builder's own clients send the header:

- The window sends it on every call (`clientOptions` in `apps/desktop/src/daemon/client.ts`).
- A paired device loads the same app from the share listener and calls it directly with its device token
  (`apps/daemon/src/api/credential.ts`), through the same `createDaemonClient`
  (`apps/desktop/src/served/served-connection.ts`). The listener's CORS allows the header.
- The review router's door strips every `x-10db-*` header (`apps/router/src/door-request.ts`). It is not a device
  path, and nothing through it can change these settings.

Left open, on purpose:

- Deletes: removing a trust grant or a network host only narrows what agents may do.
- `PATCH /judge`'s other fields (`enabled`, `accountId`, the other decisions). With the judge off, or on another
  of the builder's accounts, a call goes to 10db's rules, which ask or skip (`apps/daemon/src/trust/call-judge.ts`).
  A first judge that can't answer falls back to the rules too (`apps/daemon/src/trust/crosses-limit.ts`). The
  other decisions don't decide what a call may do.
- The other project fields. Harness settings are filtered: 10db drops their sandbox, permissions, auto mode and its
  hook events. Gate-sandboxed commands run under the gate's sandbox. `guestDocker` adds nothing
  `appStartCommand` can't already do with Docker. `isolate` and `hazards` narrow.
- One-way paths, watchpoints, radar, capacity, keep-awake, self-update, off-site backup, sessions settings and the
  network-host scan. None widens what a session may run or reach.
- `POST /projects` with the three project fields. A follow-up task covers it.

## Why

The window's token proves the call came from a process that holds it, not that the builder made it. The window's
token can reach a process an agent drives. The 10db-task skill's token passes the auth matrix like the window's.
Before this, an agent could turn auto mode on, add an allowed command or lower the limits judge's floor, then act
on its own grant. Letting agents do more has to be the builder's own act, as delegation already was.

One list in one file, checked by one test, keeps the rule from drifting the way a handler-by-handler check would.
The header check reuses `answererOfRequest`, so the window, a paired device and the Inbox's own builder check agree
on who the builder is. A device still changes every one of these settings, so the builder away from the Mac loses
nothing.

The same gate runs on every account kind: it is a daemon HTTP check and asks nothing of the provider.
