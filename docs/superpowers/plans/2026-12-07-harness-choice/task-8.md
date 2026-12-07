# Task 8: the Harness section

Read the plan index's Brief, Global Constraints and Interfaces first, then task 7b's report. Decision: "The
project chooses the harness, per account".

## Files

- `apps/desktop/src/views/settings/project-billing.tsx` and `harness-settings-section.tsx` become one
  `project-harness-section.tsx`. Everything Billing holds moves into it unchanged in behaviour: Account, Backup
  Account, Switch At, Spending Limit and the Daily Ceiling card. The two harness pickers are added.
- `settings/sections.ts`:
  - one `Harness` section under Agents replaces `Billing` and `HarnessSettings`;
  - both old keys land on it through `RETIRED_SECTIONS` (`sections.ts`, around line 124);
  - the section's "Planned" note carries over;
  - the four links that open `SettingsSectionKey.Billing` keep working.
- The other files that name the two sections: `general-field-homes.ts`, `section-body.tsx`,
  `section-bylines.ts`, `settings-nav.tsx`. `generated/settings-index.ts` is regenerated with its command, never
  edited by hand.
- `settings/general-values.ts:451`: the per-harness settings fields.
- One extended e2e flow: `apps/desktop/e2e/loop.spec.ts`, which opens Billing with an OpenRouter account
  (around lines 1132–1150).
- `apps/desktop/src/views/settings/AGENTS.md`.

## Interfaces (quoted from the index)

```ts
export interface HarnessChoice {
  readonly harness: Provider;
  readonly label: string;
  readonly accounts: readonly { readonly accountId: AccountId; readonly rule: HarnessRule }[];
}
export function harnessChoices(accounts: readonly { readonly id: AccountId; readonly kind: SupportedAccountKind; readonly archived: boolean }[]): readonly HarnessChoice[];
export function projectHarness(project: { readonly harnesses: ProjectHarnesses }, account: { readonly id: AccountId; readonly kind: SupportedAccountKind }): Provider | null;
```

## Behaviour

- **Runs on:**
  - **Harness select:** one option per `HarnessChoice`, labelled with `label`. An option with no allowed,
    unarchived account is disabled: "No account can run Codex: add a ChatGPT plan or OpenRouter in Accounts."
    Derive the kinds named from the table.
  - **"billed to" select:** every account. One the chosen harness can't run is disabled, with its rule's `why`
    as the option's description.
  - Changing the harness to one the current account can't run clears the account until one is picked. Nothing
    is saved until the pair is valid. Use the existing pair pattern (`pair.set`).
  - The harness shown is `projectHarness(project, account)`.
- **Backup:** the same pair of selects, clearable. The help text and the cap rule are as today.
- **Switch At:** as today.
- **Settings cards:** one table keyed by `HarnessChoice['harness']` maps each harness to its cards. Claude's
  cards are the settings JSON plus `ClaudeEffectiveCard`, and Codex's are `CodexFeaturesCard` plus
  `CodexEffectiveCard`.
  - Render the main pair's harness first.
  - Render the backup's harness after it, if it differs, with "(on backup)" in each card's title.
  - A harness in neither pair isn't shown. Its stored settings are kept.
- **Look:** the rows read as the brief's sketch. This is a cheap UI choice: make it, and show screenshots
  (`screens` skill) in the pull request.

## Tests

- Extend the e2e flow:
  - open Settings › This Project › Harness on a project with a Claude-plan account;
  - set the backup to Codex on the OpenRouter account that flow already creates (OpenRouter runs Codex). No
    `codex_signin` setup exists in the e2e;
  - assert the Codex cards appear marked "(on backup)", and that the Claude-plan account is disabled under
    Codex with the terms sentence;
  - reload and assert the pair persisted.
- No rendered-component test (`.claude/rules/testing.md`).
