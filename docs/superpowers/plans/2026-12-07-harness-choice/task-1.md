# Task 1: the traits table, labels, launch homes, accounts, agent pins

Read the plan index's Brief, Global Constraints and Interfaces first. Decision
(`docs/architecture/decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md`): "How a
harness behaves is one daemon table".

## Files

- `packages/contracts/src/harnesses.ts` (new; `HARNESS_LABEL` only, exported from the index).
- `packages/contracts/src/accounts.ts`: `signsInWithLogin` and the `METERED` list become
  `Record<SupportedAccountKind, boolean>` tables. Their exports and behaviour stay the same.
- `apps/daemon/src/sessions/harness-traits.ts` (new) and `sessions/index.ts`.
- Inventory A, F and H (`branch-sites.md`): `environment/launch.ts`, `accounts/account-homes.ts`,
  `sessions/account-check.ts`, `sessions/fake-adapter.ts`, `daemon/start.ts:2625`, `accounts/cards.ts`,
  `accounts/service.ts`, `packages/db/src/store/accounts.ts:200`, `environment/agent-pins.ts`,
  `environment/system-check.ts`, `packages/contracts/src/system.ts`.
- `apps/daemon/src/sessions/AGENTS.md`: a note on the traits table and the rule against comparing harnesses.

## Interfaces (quoted from the index)

```ts
export const HARNESS_LABEL = { [Provider.Claude]: 'Claude Code', [Provider.Codex]: 'Codex' } as const satisfies Record<Provider, string>;
export interface HarnessTraits { /* every field, as in the index */ }
export const HARNESS_TRAITS: { readonly [H in Provider]: HarnessTraits };
```

The task creates `HarnessTraits` with every field the index lists, and fills both rows from today's branches.
Tasks 2–4 read these fields. A field one of them finds missing is added by that task and named in its pull
request.

## Behaviour

- **Homes and login variables:**
  - `sessionConfigDir`, the session and takeover home variables and `droppedBy` read `HARNESS_TRAITS[harness]`;
  - `accountConfigDir` takes the folder from `home.accountFolder`;
  - the home paths and env names are the same strings as today.
- **`launch.ts:246`** switches on the account's harness to pick the sign-in command.
- **`launch.ts:360–441`:** the per-kind env switch stays a switch on kind. Only the home variable's name comes
  from `HARNESS_TRAITS[harness].home.envVar` (the session's and the takeover's, today `:361` and `:403`).
  - The kind-specific `CLAUDE_*` env is "Unclear" item 7 in the inventory. It is decided by the first plan that
    lets a kind run two harnesses.
  - Today each kind runs one harness, so a kind arm always meets its own harness.
- **Identity:**
  - `account-check.ts:129`, `cards.ts:422` and `store/accounts.ts:200` become exhaustive switches on kind;
  - `account-check.ts:144` switches on harness.
- **Labels:** `cards.ts:69` reads `HARNESS_LABEL`.
- **`accounts/agent-trial.ts:29`** compares a harness with an `AgentTool`. Rewrite it as
  `HARNESS_TRAITS[harness].tool === tool`.
- **Agent tooling:**
  - `AgentTool` stays its own `as const` object. A `satisfies Record<Provider, AgentTool>` map in the traits
    table (`tool`) ties the two together;
  - `system-check.ts` iterates `Object.values(AgentTool)` where it listed the two by hand;
  - the DTO keeps its `claudeCode`/`codex` fields (out of scope).
- **The K rows** here (`launch.ts:337`, `account-homes.ts:28`, `service.ts:289`) stay kind checks. They are
  about the credential. `account-homes.ts:28` takes the harness from the account's harness function of the day
  (`harnessOf`; task 7a replaces it with `signInHarnessOf`), not a literal.

## Tests

None new. Run `pnpm exec vitest related` on every changed file, then typecheck and lint. The existing launch,
account-check, homes and system-check tests prove nothing changed. A test that needs an assertion changed
means behaviour changed: stop and report it.
