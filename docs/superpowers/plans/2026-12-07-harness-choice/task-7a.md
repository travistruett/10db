# Task 7a: the launcher takes the harness, and every harness read has one source

Read the plan index's Brief, Global Constraints, Interfaces ("Where each harness read comes from") and the state
table first. Then read task 6's report. Decision: "The project chooses the harness, per account" and "Accounts
no longer store a harness".

## Files

- `apps/daemon/src/environment/launch.ts`:
  - `session` and `takeover` take `harness` (Interfaces);
  - `probe` runs on `signInHarnessOf(account.kind)`;
  - `harnessFor(account)` and `expectation` use the harness they're given.
- `environment/account-agent.ts`: `projectAgentOf` and `signInAgentOf` replace `accountAgentOf`.
- Every caller of `session`, `takeover` and `probe`. Review counted 20 non-test call sites in 13 files.
- Every generic `harnessOf`/`requireHarness`/`accountAgentOf` use in `branch-sites.md`'s last section,
  including the sites review added.

## Interfaces (quoted from the index)

```ts
export interface Launcher {
  session(account: AccountRow, harness: Provider, model: string, accountModels: readonly AccountModelDto[]): SessionLaunch;
  takeover(account: AccountRow, harness: Provider, model: string, accountModels: readonly AccountModelDto[]): TakeoverLaunch;
  probe(account: AccountRow): ProbeLaunch;
}
export function projectAgentOf(project: Pick<ProjectDto, 'harnesses'>, account: Pick<AccountRow, 'id' | 'kind' | 'label'>): AccountAgent;
export function signInAgentOf(account: Pick<AccountRow, 'kind'>): AccountAgent;
export function projectHarness(project: { readonly harnesses: ProjectHarnesses }, account: { readonly id: AccountId; readonly kind: SupportedAccountKind }): Provider | null;
```

## Behaviour

- **Each site reads its harness from exactly one of the index's three sources.**
  - **Project work:** lanes, passes, Plan, chat, the Linear reporter, area naming, routing inputs, the read-back
    `onUnread` path's next launch, and Radar runs for a project.
  - **Account errands:** sign-in, probe, model refresh (`list-refresh.ts`), `catalogue/model-rows.ts`,
    `catalogue/profiles.ts`, account cards, `outage-breaker.ts`, `agent-trial.ts`, `mcp-sign-ins.ts`,
    `account-judges.ts`.
  - **Existing session** (the session row's `provider`):
    - takeover (`takeover/prepare.ts`);
    - the takeover's servers (`daemon/start.ts:2915`, which today calls `requireHarness(row)` on the project's
      current account: change it to `source.harness`);
    - `runner/read-back.ts:65`;
    - `mcp/capability-covers.ts:32`.
  - Put the full classification in the pull request, one line per site. A site that fits none of the three is
    a finding: report it, don't guess.
- **Session launch refusal.** `session` and `takeover` refuse a pair `harnessRule` refuses, before any secret is
  read, with `InvalidError` and the rule's `why`.
- **No behaviour change.** Every kind allows one harness, so every source gives today's harness. The existing
  suite is the guard.

## Tests

None new. Run `vitest related` on the changed files, plus typecheck and lint.
