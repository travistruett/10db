# Task 6: the pair table, the project's harness map, the store's checks

Read the plan index's Brief, Global Constraints, Interfaces and state table first. Decision: all of it.

## Files

- `packages/contracts/src/harnesses.ts`: everything in the index's contracts block except `HARNESS_LABEL`,
  which task 1 added.
- `packages/contracts/src/accounts.ts`:
  - `HARNESSES_OF_KIND` is removed, and its callers use `harnessesOf`;
  - the `harness` field leaves every account settings schema, along with `harnessOfKind`'s refine;
  - `harnessOf` and `requireHarness` stay for now, rewritten as `signInHarnessOf(kind)`. Task 7b removes them.
- `packages/contracts/src/entities.ts`: `ProjectDto.harnesses`, `ProjectDto.provider` removed, the
  `ProjectPatch` and `ProjectInput` fields.
- `packages/db/src/schema.ts`:
  - `projects.harnesses`: JSON text, not null, default `'{}'`;
  - `projects.provider` dropped;
  - the migration from `pnpm --filter @10db/db generate`, last on the branch.
  - Check that the generated SQL adds the column with `ALTER TABLE … ADD` and drops with
    `ALTER TABLE … DROP COLUMN`, not a table rebuild (`packages/db/AGENTS.md`). If drizzle-kit rebuilds the
    table, drop the column in a later migration instead, and say so.
- A custom migration (`drizzle-kit generate --custom`) that runs
  `UPDATE accounts SET settings = json_remove(settings, '$.harness')`. Account settings are strict objects, so a
  stored key would no longer parse.
- `packages/db/src/store/projects.ts` (`insertProject`, `updateProject`, `checkFallback`, `accountFor`) and
  `store/accounts.ts:86` (`refuseAccountWithoutHarness`).
- `apps/daemon/src/team/routing-inputs.ts` takes `{ accountId, harness }` (Interfaces), and its three callers
  pass the harness for that account:
  - `daemon/area-namer.ts:36` and `daemon/services.ts:1598` pass `requireProjectHarness(project, account)`;
  - `daemon/account-judges.ts:35` has no project. It is an account errand, so it passes
    `signInHarnessOf(account.kind)`.
  `runner/runner.test.ts:2977` reads `project.provider` and is updated.
- `packages/contracts/src/account-harness.test.ts`: rewritten for `harnessesOf` and `HARNESS_RULES`. It asserts
  the same five allowed pairs.
- `packages/contracts/generated/`: regenerated with the repo's generate command, never edited by hand.
- `docs/architecture/db-storage.md`: the projects columns.
- `docs/superpowers/specs/2026-11-21-10db-accounts-harnesses-and-sign-ins-design.md`: add a dated note under
  "Accounts and harnesses" and "Data" naming this decision. The rest of the spec stays as written.
- The stale comment on `AccountKind.OpenRouter` (`accounts.ts:17`, "no harness runs it yet").
- `packages/contracts/AGENTS.md` and `packages/db/AGENTS.md`.

## Interfaces (quoted from the index)

```ts
export const HarnessLimit = { Terms: 'terms', Unsupported: 'unsupported', NotChosen: 'not_chosen' } as const;
export type HarnessRule =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly limit: HarnessLimit; readonly why: string };
export const HARNESS_RULES: { readonly [K in SupportedAccountKind]: { readonly [H in Provider]: HarnessRule } };
export function harnessesOf(kind: SupportedAccountKind): readonly Provider[];
export function harnessRule(kind: SupportedAccountKind, harness: Provider): HarnessRule;
export function signInHarnessOf(kind: SupportedAccountKind): Provider;
export function projectHarness(project: { readonly harnesses: ProjectHarnesses }, account: { readonly id: AccountId; readonly kind: SupportedAccountKind }): Provider | null;
export function requireProjectHarness(project: { readonly harnesses: ProjectHarnesses }, account: { readonly id: AccountId; readonly kind: SupportedAccountKind; readonly label: string }): Provider;
export const ProjectHarnesses = z.record(AccountId, z.enum(Provider));
export interface HarnessChoice { readonly harness: Provider; readonly label: string; readonly accounts: readonly { readonly accountId: AccountId; readonly rule: HarnessRule }[] }
export function harnessChoices(accounts: readonly { readonly id: AccountId; readonly kind: SupportedAccountKind; readonly archived: boolean }[]): readonly HarnessChoice[];
```

## The table's rows

| kind | `claude` | `codex` |
|---|---|---|
| `claude_subscription` | allowed | terms: "Anthropic's terms allow a Claude plan's login only in Claude Code." |
| `anthropic_api_key` | allowed | unsupported: "Codex doesn't run Claude models on an Anthropic key." |
| `bedrock` | allowed | unsupported: "Codex reaching Claude on Bedrock isn't verified." |
| `codex_signin` | unsupported: "Claude Code can't sign in with a ChatGPT plan." | allowed |
| `openrouter` | not_chosen: "Claude Code on OpenRouter is left out by your call." | allowed |

Key order puts the allowed harness first, so `harnessesOf` returns today's `HARNESSES_OF_KIND` exactly. Each
row's comment cites its source:
- the Claude Code legal-and-compliance page for the terms row;
- `docs/superpowers/specs/2026-11-21-10db-accounts-harnesses-and-sign-ins-design.md` "Calls you might
  disagree with" for the others.

## Behaviour (state table rows: every "Builder changes" row. Decision: "One table decides which harness may run on which account kind")

- **Writes:** every check is in the store, inside the write transaction. A patch holds account ids, not kinds,
  so the schema checks only shapes.
  - `insertProject` and `updateProject` take `harness` with `accountId`, and `fallbackHarness` with
    `fallbackAccountId`. Each one given sets `harnesses[thatAccountId]`.
  - A harness given without its account applies to the project's account after the patch: the patch's own, else
    the current one. The same goes for the fallback.
  - A `fallbackHarness` when the fallback after the patch is null is refused with `InvalidError`.
  - Each pair is checked with `harnessRule(kind, harness)`. A refused pair throws `InvalidError` with the rule's
    `why`.
  - An account whose kind allows no harness is refused as today (`refuseAccountWithoutHarness`, rewritten on
    `harnessesOf`).
- **Defaults:** an omitted harness leaves the map alone, so the kind's first applies. Nothing is backfilled.
- **The project's DTO** carries `harnesses`. An entry for an archived account stays.
- **The schema** checks only that each harness is a `Provider`.

## Tests

One new test, through the wiring of the pure table, on a real SQLite file. Add it to the existing
`store/projects` test file:
- binding a `claude_subscription` account with `harness: 'codex'` is refused with the terms sentence;
- the same with `fallbackHarness` is refused;
- binding it with `'claude'` stores `{ [id]: 'claude' }` and `projectHarness` reads it back.

Value card: `protects=a refused account-and-harness pair is never stored; fails_when=a pair the provider's
terms forbid is written for a project; why_new=permissions and a pure rule table (core); no_claim=the launcher's
own refusal (task 7a).`

The migration's own check is `make gate`'s drift step, run by CI. Open a copy of the builder's database
(`~/Library/Application Support/10db/10db.sqlite`, copied to scratch) with the migrated daemon once, and put
the result in the pull request.
