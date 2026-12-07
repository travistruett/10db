# Task 5: desktop sites, the lint rule, the third-value probe

Read the plan index's Brief, Global Constraints and Interfaces first, then the report of task 4. Decision: "How
a harness behaves is one daemon table" (the lint rule).

## Files

- Inventory G:
  - `apps/desktop/src/views/radar/assistant-name.ts`
  - `settings/accounts/identity-check.tsx`, `settings/accounts/connect-account.tsx`, `sign-in-steps.tsx`
  - `settings/sign-ins/connect-service-button.tsx`
  - `settings/agent-copies-section.tsx`
  - `settings/project-trust-section.tsx`
- `eslint.config.js`.
- `apps/desktop/AGENTS.md` and `apps/daemon/AGENTS.md`: one line each on the rule.

## Behaviour

- **Labels** read `HARNESS_LABEL[harness]`. The desktop may import `HARNESS_LABEL`, but the ban on importing
  `Provider` stays.
- **`connect-service-button.tsx:63`** reads a field the sign-in DTO carries: `signInOpens: 'terminal' | 'app'`,
  filled by the daemon from `mcpSignIn`. It no longer compares `harnessOf(...)` with `'codex'`.
- **Kind rows** become exhaustive switches on kind.
- **The lint rule.** One `no-restricted-syntax` entry in the shared TypeScript block: a `BinaryExpression` with
  operator `===`, `!==`, `==` or `!=` where either side is `MemberExpression[object.name='Provider']`. Message:
  "Read HARNESS_TRAITS or switch exhaustively; see
  `docs/architecture/decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md`."
  - The rule is off for the single-harness adapter files (the index's list) and for test files.
  - A second selector, in `apps/desktop/src` and `apps/daemon/src`, bans comparing with the string literals
    `'claude'` and `'codex'`. Check the hits first: a tool or binary name that isn't a harness gets the rule
    turned off on that line, with its reason.
  - Neither selector catches `includes` over a list of harnesses, or a harness compared with an `AgentTool`.
    Review checks those (Global Constraints).
  - Repeat the rule in each later block that replaces `no-restricted-syntax`. The file already does this for
    `no-restricted-imports`.
- **The probe.** This proves Part 1 and is not committed.
  - On a scratch branch, add `Provider.Probe = 'probe'` and run `pnpm -r typecheck` and `pnpm lint`.
  - Every error must be at a decision point: a `Record<Provider,…>` row, an exhaustive switch, a
    `HARNESS_TRAITS` row, `HARNESS_LABEL`, `HARNESSES_OF_KIND`, or the main.ts adapter map.
  - Paste the error list, grouped by file, into the pull request. Any error elsewhere is fixed before the pull
    request opens.
  - Then grep for `'claude'`, `'codex'`, `includes(`, `AgentTool.` and `Provider.`. This covers the comparisons
    a new value produces no type error for.
  - Every ⚠ site in the inventory must show up either as a probe error or as a trait read. List any that don't.
  - Delete the scratch branch.

## Tests

None new. The lint rule proves itself on the probe: commit no code that would break it. Run `vitest related`
on the changed desktop files, plus typecheck and lint.
