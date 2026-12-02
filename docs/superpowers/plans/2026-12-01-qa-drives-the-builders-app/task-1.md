# Task 1: a QA step in the builder's folder reaches their app

Read the index's Brief and Global Constraints first. Size: Core (a sandbox reach rule). No dependency.
Implements the decision's **Reach** section.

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
  readonly checkout: string;
  readonly repoPath: string;
  readonly copyId: CopyId | null;
  readonly inPass: boolean;
  readonly appUrl: AppUrl | null;
}): BuilderApp | null;
// LaneBrowserSession
  readonly builderApp: BuilderApp | null;
// PortSession
  readonly builderAppPort: number | null;
```

`builderAppFor` returns `{ appUrl, port }` only when all of these hold:

- `role === StepRole.Qa`;
- `checkout === repoPath`;
- `copyId === null` and `!inPass`;
- `appUrl !== null`, and `laneUrlTarget(appUrl)` is of kind `port`.

Otherwise it returns null. A `*.localhost` address passes `AppUrl` but not `laneUrlTarget`, so it gets null
(S8). `checkoutOf` returns `repoPath` itself for a batch with no worktree, so plain equality is the Your-folder
test. A worktree-mode task has a null `copyId` too, which is why the checkout is compared (S3).

**The rule in `portVerdict`.** Place it after the ledger branch (`if (session.loopback && ledgerOwners.length ===
listeners.length) {...}`, ~lane-reach.ts:209-216) and before the compose rule. A lane's own server on that port
therefore keeps today's reach (S11). When `port === session.builderAppPort`:

1. `connectTo = addressCovered(listeners.map((l) => bare(l.address)))`. When that is null, refuse with
   "`<port>` is not bound to loopback".
2. Otherwise return `accepted(connectTo, false)`. The probe stays: the process that accepts must be one of the
   `lsof` listeners. This is the compose rule's acceptor check. It refuses a root-owned `127.0.0.1:P` that
   shadows Docker's wildcard socket.

`fixedPortRefusal` and the "nothing listens" check still run first (S10). The compose rule and the loopback
switch are untouched.

**In the runner (S1-S4, S8).**

```ts
const qaBuilderApp = builderAppFor({
  role: step.role,
  checkout,
  repoPath: getProject(db, row.projectId).repoPath,
  copyId: sessionCopyId,
  inPass: pass !== null,
  appUrl: getProject(db, row.projectId).appUrl,
});
```

Use the stored project, not `projectAtCheckout(project, checkout)`, which rewrites `repoPath`. Read the project
once. The value is fixed for the session.

**Tests** (core sandbox gate and reach, pure rows first; prove each goes red against the unchanged code):

- A `builderAppFor` table in `lane-reach.test.ts`, with these rows:
  - Qa in `repoPath` with `http://localhost:8800`: port 8800;
  - Implement: null;
  - Review: null;
  - a worktree checkout: null;
  - a null `appUrl`: null;
  - `http://app.localhost:8800`: null;
  - a copy id: null;
  - `inPass`: null.
- A `portVerdict: the builder app rule` table in `lane-reach.test.ts`, with these rows:
  - the builder port with a stranger's `*` listener that accepts: owned `127.0.0.1`;
  - the same port with `builderAppPort: null`: refused (today);
  - `builderAppPort` set and a different stranger port asked: refused;
  - a `::1`-only listener: owned `::1`;
  - a non-loopback listener address: refused "not bound to loopback";
  - an acceptor that is not a listener: refused "another process answers";
  - the builder port equal to the daemon's port: refused "10db's own port";
  - the lane's own listener on the builder port: owned by the ledger rule.
- `test/lane-browser.test.ts`: extend the existing test. After the refusal of `b`, open `b` from a second
  session whose `builderApp` is `{ appUrl: http://127.0.0.1:<b.port>, port: b.port }`. Expect status 200 and
  `b.requests` `['/']`. This proves `port-owner.ts` passes the field to the rule and the proxy honours it.
- Value card for the commit:
  `Value: protects=only a QA session in the builder's folder, outside any copy or pass, gains reach, and only to
  their app's port; fails_when=a step, checkout, copy or pass session that is not that one gains reach, another
  port is owned, or the builder port is refused; why_new=sandbox reach (core); no_claim=that the app at that
  port serves the task's change`.

**Check it.** `pnpm exec vitest related apps/daemon/src/lane-browser/builder-app.ts
apps/daemon/src/lane-browser/lane-reach.ts apps/daemon/src/lane-browser/port-owner.ts
apps/daemon/test/lane-browser.test.ts`, plus typecheck and lint of the daemon. Live: task 3.
