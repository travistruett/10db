# Task 1: a QA step in the builder's folder reaches their app

Read the index's Brief and Global Constraints first. Size: Core (a sandbox reach rule). No dependency.

**Files:**

- New `apps/daemon/src/lane-browser/builder-app.ts`: `BuilderApp` and `builderAppFor`. Export both from
  `lane-browser/index.ts`.
- `apps/daemon/src/lane-browser/session.ts`: `LaneBrowserSession.builderApp`.
- `apps/daemon/src/lane-browser/lane-reach.ts`: `PortSession.builderAppPort` and the builder-app rule in
  `portVerdict`.
- `apps/daemon/src/lane-browser/port-owner.ts`: `createPortOwner` sets `builderAppPort` from
  `session.builderApp?.port ?? null`.
- `apps/daemon/src/runner/runner.ts`, only in these places:
  - `laneBrowserSession` (~1052) takes a `builderApp: BuilderApp | null` and sets it;
  - beside `qaAppCommand` (~3940), compute `qaBuilderApp`;
  - the `browser: laneBrowserSession(...)` call (~4720) passes it.
- Construction sites that must now set `builderApp: null`: `pictures/browser.live.test.ts`,
  `test/lane-browser.test.ts`, and `lane-reach.test.ts`'s `session()` default (`builderAppPort: null`).
- Tests: `lane-browser/lane-reach.test.ts` (rows) and `test/lane-browser.test.ts` (one extension).

**Implements, exactly:**

```ts
export interface BuilderApp {
  readonly appUrl: AppUrl;
  readonly port: number;
}
export function builderAppFor(input: {
  readonly role: StepRole;
  readonly inBuilderFolder: boolean;
  readonly appUrl: AppUrl | null;
}): BuilderApp | null;
// LaneBrowserSession
  readonly builderApp: BuilderApp | null;
// PortSession
  readonly builderAppPort: number | null;
```

`builderAppFor` returns null unless `role === StepRole.Qa`, `inBuilderFolder`, and `appUrl !== null` with
`laneUrlTarget(appUrl)` of kind `port`. A `*.localhost` address passes `AppUrl` but not `laneUrlTarget`, so it
gets null (S8). Otherwise it returns `{ appUrl, port }`.

**The rule in `portVerdict`.** Add it after the `listeners` unread and empty checks, before the ledger rule. When
`port === session.builderAppPort`:

1. `connectTo = addressCovered(listeners.map((l) => bare(l.address)))`. When that is null, refuse with
   "`<port>` is not bound to loopback".
2. Otherwise return `accepted(connectTo, false)`. The probe stays: the process that accepts must be one of the
   `lsof` listeners. This is the compose rule's acceptor check. It refuses a root-owned `127.0.0.1:P` that
   shadows Docker's wildcard socket.

`fixedPortRefusal` still runs first, so an app address on the daemon's port stays refused (S10). The ledger,
compose and loopback-switch rules are untouched. The builder's app is reached whoever started it, because the
builder named it, and the lane's `sandboxLoopback` switch is about the lane binding ports, not reaching one.

**In the runner (S1-S4, S8).**

```ts
const qaBuilderApp = builderAppFor({
  role: step.role,
  inBuilderFolder: checkout === getProject(db, row.projectId).repoPath,
  appUrl: getProject(db, row.projectId).appUrl,
});
```

Compare with the stored `repoPath`, not `projectAtCheckout(project, checkout)`, which rewrites it. `checkoutOf`
returns `repoPath` itself for a batch with no worktree, so plain equality is the Your-folder test. Don't key it
on `sessionCopyId === null`: a worktree-mode task has no copy id either, and the builder's app doesn't serve its
change (S3). Read the project once if `getProject` is already in scope there.

**Tests** (core sandbox reach, cheapest rung first; prove each goes red against the unchanged rule):

- `lane-reach.test.ts`: a `describe('portVerdict: the builder app rule')` table with these rows:
  - the builder port with a stranger's `*` listener and that listener accepting: owned `127.0.0.1`;
  - the same port with `builderAppPort: null`: refused (today);
  - a `::1`-only listener: owned `::1`;
  - a non-loopback listener address: refused "not bound to loopback";
  - an acceptor that is not a listener: refused "another process answers";
  - the builder port equal to the daemon's port: refused "10db's own port".
- `test/lane-browser.test.ts`: extend the existing test. After the refusal of `b`, open `b` from a second
  session whose `builderApp` is `{ appUrl: http://127.0.0.1:<b.port>, port: b.port }` and expect status 200 and
  `b.requests` `['/']`. This proves `port-owner.ts` passes the field to the rule and the proxy honours it.
- Value card for the commit:
  `Value: protects=a QA lane in the builder's folder reaches only their app's port beyond its own servers;
  fails_when=the builder port is refused, or any other port or session kind gains reach; why_new=sandbox reach
  (core); no_claim=that the app at that port serves the task's change`.

**Check it.** `pnpm exec vitest related apps/daemon/src/lane-browser/lane-reach.ts
apps/daemon/src/lane-browser/port-owner.ts apps/daemon/test/lane-browser.test.ts`, plus typecheck and lint of the
daemon. Live: task 3.
