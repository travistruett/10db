# Harness choice: the daemon is ready for a third harness, and a project picks its harness

## Brief

**Size: Core.** Part 1 is a refactor of about 80 branch sites in the daemon and the app, and it touches the
sandbox, the judge's floor and credential env. Part 2 is a data change: a new column, a dropped column, an
account setting removed, and the table of allowed account-and-harness pairs. Decision:
`docs/architecture/decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md`.

**What changes for you.**
- **Part 1:** nothing you can see. Claude and Codex lanes, chats, Plan sessions and sign-ins behave exactly as
  today. A third harness (AGY, FreeHand, Pi) becomes one value plus filling in two tables. Typecheck then names
  every place that still has to decide how the new harness behaves; today a third harness would silently act as
  Claude in 45 places.
- **Part 2:** Settings › This Project gets one **Harness** section in place of Billing and Harness Settings:
  - **Runs on** `[Claude Code ▾]` billed to `[Claude plan ▾]`.
  - **Backup** `[Codex ▾]` billed to `[ChatGPT plan ▾]`.
  - **Switch At**.
  - A settings card for each harness in use, with the backup's marked "on backup".
  - An account that can't run the chosen harness is greyed out with the reason, for example "Anthropic's terms
    allow a Claude plan's login only in Claude Code."

**What it buys.** AGY for Gemini accounts, or FreeHand, becomes an adapter plus two table rows, not a hunt
through the daemon. The ToS rules live in one table, and both the store and the launcher enforce it. You pick a
harness per project and see only that harness's settings.

**What could go wrong, and how we'd know.**
- **Part 1 changes behaviour by accident.** The whole existing suite runs unchanged in CI. A test edited for
  anything but an import is named in its pull request. The last task adds a throwaway third harness on a scratch
  branch and records every place typecheck stops at, which shows nothing was missed.
- **Part 2's migration breaks a project.** Nothing is backfilled: an empty map means today's harness for every
  account, because every kind still allows exactly one.
  - The migration adds one column and drops `projects.provider`, which is only read as a fallback in
    `routing-inputs.ts`.
  - It also strips `accounts.settings.harness`. The schema only ever let that key equal the kind's single
    harness.
  - We'd know at the first launch after upgrading.
- **Conflicts with work in flight.** Part 1 touches about 40 files, `runner.ts` among them. It lands as three
  small pull requests, not one big one.

**Calls you might disagree with.**
1. **A harness per account within the project** (your call, 2026-12-07). Cross-harness fallback stays.
2. **With today's table the picker has nothing to choose.** Every kind allows exactly one harness, so the
   Harness section shows each option with why it's greyed out, and the map can only hold defaults.
   - The pieces that make a second harness on one account runnable come with the first kind that allows two
     (for example OpenRouter running Codex or FreeHand). These are a config dir per harness, model lists and
     MCP sign-ins.
   - A smaller cut is possible: ship the table, the checks and the reasons now, and add the map with that
     kind.
3. **Account-level work stays on the kind's first harness.** Signing an account in, probing who it is,
   listing its models and MCP sign-ins all run on that harness. When a kind first allows a second harness, that
   harness's plan decides whether these differ per harness.
4. **No unit tests in Part 1.** The existing suite is the guard. Part 2 adds one test of the pair table
   through the store, and extends one e2e flow. The harness half of "a lane never resumes across pairs" stays
   unguarded until a kind allows two harnesses, because no test can isolate it before then.
5. **A stored pair that a later release refuses doesn't stop the project.** It runs on the kind's first
   harness and leaves one Inbox item, per the trust rule: a task that stops to wait on the builder is a bug.
6. **The two harness-settings columns stay as columns** instead of moving into one JSON map, so their data
   doesn't need moving. A new harness adds its own column plus one row in the settings table.

**Needed from you:** nothing; reply to approve. Separately, for AGY later: Google's FAQ allows driving the
unmodified `agy` headlessly, but a Google staff reply says delegating to `agy -p`/`agy acp` from an external
harness is "not supported under consumer plans". So AGY's pair with a Google sign-in needs your call when we
add it. A Gemini API key is clearly fine.

---

## Scope

In:
- **Part 1 (tasks 1–5):** every non-adapter site that branches on the harness becomes a trait read, an
  exhaustive switch or an adapter call, and a lint rule stops new ones.
- **Part 2 (tasks 6–8):**
  - the pair table;
  - the project's harness map;
  - launches, moves and resumes keyed by the (account, harness) pair;
  - the Harness section and its e2e.

Out:
- Any third harness or account kind: AGY, FreeHand, a Gemini kind.
- Per-harness account homes, model lists and MCP sign-ins for a kind that allows two harnesses.
- Merging the two harness-settings columns.
- The desktop's `SystemCheckDto` shape beyond keying it by tool (task 1).

## Global Constraints

- **Part 1 preserves behaviour for Claude and Codex, byte for byte where it is text:**
  - the same env, homes, prompts, sandbox profiles, judge floor, refusals and labels;
  - the existing tests pass, with only mechanical import edits;
  - a task that has to change a test's assertion stops and reports instead.
- **Two tables, one question each:**
  - `HARNESS_TRAITS` (daemon) answers how a harness behaves.
  - `HARNESS_RULES` (contracts) answers which harness may run on which kind.
  - No other code decides either.
  - **Data that differs is a trait.** **Code that differs** is an exhaustive `switch` over `Provider`, or a method
    on the adapter when the adapter already owns that code.
- **No `===`/`!==` on a harness outside the single-harness adapter files**
  (`apps/daemon/src/sessions/claude-*.ts`, `sessions/codex-*.ts`, `sessions/full-access.ts`):
  - this covers ternaries, `includes` over a list of harnesses, a harness compared with an `AgentTool`
    (compare `HARNESS_TRAITS[h].tool`), the string literals `'claude'` and `'codex'`, and SQL in `packages/db`
    that tests `sessions.provider` against a literal;
  - task 5's lint rule enforces it for TypeScript, in the daemon and in the desktop;
  - SQL is checked by review.
- **A kind check that stands for the harness is rewritten.** This is a K row in `branch-sites.md`: a check on
  `ClaudeSubscription` that really means "Claude Code with a claude.ai login". It becomes a check on the
  harness's trait together with the kind (for example `traits.claudeAiConnectors && kind === ClaudeSubscription`).
  A check that is truly about the credential stays a kind check: identity, metering, secrets, decisions.
- **Desktop keeps the import ban on `Provider`.** It gets harness ids and labels from the DTOs and contract
  helpers in Interfaces. Harness-specific UI is one exhaustive table keyed by `HarnessChoice['harness']`, never a
  string comparison.
- **Pairs are checked twice:** by the store inside the write transaction (a refusal with the rule's `why`),
  and by the launcher before any secret is read. A patch holds an account id, not a kind, so the schema can't
  check a pair.
- Migrations (task 6) are generated last on the branch, after its final merge of `main`.
- Tests follow `.claude/rules/testing.md`: each card names its tests, each is proved red first, and each
  carries a value card. Comments and docs follow `.claude/rules/code-style.md`. A card that changes a module
  updates that module's `AGENTS.md`.
- Line numbers in `branch-sites.md` are from `885b0e774` and have drifted by up to about 375 lines. Find each
  site by its quoted check, not its number.

## Provider parity

- **Every kind keeps exactly the harness it runs today:**
  - a Claude plan, an Anthropic key and Bedrock run Claude Code;
  - a ChatGPT plan and OpenRouter run Codex.
- **Every kind sees the same Harness section,** with the same greyed-out reasons. Backups can still cross
  harnesses in both directions, as today.
- **Part 1 changes no provider's behaviour.** For a later harness, each trait row records how that harness
  differs. Where it lacks something (no steering, no subagents), it runs anyway and says so, through the
  existing `AgentCapabilitiesDto` flags.

## Interfaces

```ts
// packages/contracts/src/harnesses.ts (task 1 adds HARNESS_LABEL; task 6 the rest), exported from the index
export const HARNESS_LABEL = { [Provider.Claude]: 'Claude Code', [Provider.Codex]: 'Codex' } as const satisfies Record<Provider, string>;

export const HarnessLimit = { Terms: 'terms', Unsupported: 'unsupported', NotChosen: 'not_chosen' } as const;
export type HarnessLimit = (typeof HarnessLimit)[keyof typeof HarnessLimit];
export type HarnessRule =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly limit: HarnessLimit; readonly why: string };
/** Which harness may run on which account kind. Every pair is decided here; the first allowed one is the kind's default. */
export const HARNESS_RULES: { readonly [K in SupportedAccountKind]: { readonly [H in Provider]: HarnessRule } };
/** The kind's allowed harnesses in table order (replaces HARNESSES_OF_KIND). */
export function harnessesOf(kind: SupportedAccountKind): readonly Provider[];
export function harnessRule(kind: SupportedAccountKind, harness: Provider): HarnessRule;
/** The harness an account's own errands run on: sign-in, identity probe, model list, MCP sign-ins. Its kind's first. */
export function signInHarnessOf(kind: SupportedAccountKind): Provider;
/**
 * The harness `project` runs on `account`: its entry for the account when `harnessRule` allows it, else the
 * kind's first (a stored pair a later release refuses falls back here, the same for every reader). Null when the kind has none.
 */
export function projectHarness(
  project: { readonly harnesses: ProjectHarnesses },
  account: { readonly id: AccountId; readonly kind: SupportedAccountKind },
): Provider | null;
/** Same, or InvalidError `no harness runs <label> yet` when the kind has none (replaces requireHarness for project work). */
export function requireProjectHarness(
  project: { readonly harnesses: ProjectHarnesses },
  account: { readonly id: AccountId; readonly kind: SupportedAccountKind; readonly label: string },
): Provider;
export const ProjectHarnesses = z.record(AccountId, z.enum(Provider));
export type ProjectHarnesses = z.infer<typeof ProjectHarnesses>;

/** What the Harness section offers: each harness, and for each account whether it can run it. */
export interface HarnessChoice {
  readonly harness: Provider;
  readonly label: string;
  readonly accounts: readonly {
    readonly accountId: AccountId;
    readonly rule: HarnessRule;
  }[];
}
export function harnessChoices(
  accounts: readonly { readonly id: AccountId; readonly kind: SupportedAccountKind; readonly archived: boolean }[],
): readonly HarnessChoice[];

// ProjectDto (task 6): `harnesses: ProjectHarnesses` added; `provider` removed.
// ProjectPatch (task 6): `harness?: Provider` and `fallbackHarness?: Provider` beside `accountId` and
// `fallbackAccountId`; the store writes them into the map for those accounts.
```

```ts
// apps/daemon/src/sessions/harness-traits.ts (task 1), exported from sessions/index.ts
export interface HarnessTraits {
  /** The CLI 10db pins and runs (environment/agent-pins.ts). */
  readonly tool: AgentTool;
  /** The env var naming the agent's config dir, its default under $HOME, and the folder under an account's dir. */
  readonly home: { readonly envVar: string; readonly defaultDir: string; readonly accountFolder: string };
  /** Login variables dropped from the builder's shell for this harness. */
  readonly loginVars: readonly string[];
  /** How 10db's skills reach a session: the harness plugin dir, or inlined in the prompt. */
  readonly skills: 'plugin' | 'inline';
  /** The session needs its own temp root under the lane sandbox. */
  readonly ownTempRoot: boolean;
  /** Pictures reach the agent as stored files it reads, not bytes in the prompt. */
  readonly picturesAsFiles: boolean;
  /** Images a tool returns are steered into the model as a message. */
  readonly steersToolImages: boolean;
  /** It reads a PDF passed raw. */
  readonly readsRawPdf: boolean;
  /** Its refusal text already explains the rules the prompt would otherwise repeat. */
  readonly refusalsExplainRules: boolean;
  /** Its transcript names write tools, so the pictures' before-rule can count its sessions as writers. */
  readonly reportsWriteTools: boolean;
  /** Where web search runs: as tool calls the judge sees, or at the provider, unjudged (needs the Web switch). */
  readonly searchRuns: 'as_tool_calls' | 'at_provider';
  /** MCP sign-ins happen in the agent's own terminal (/mcp), or 10db drives them. */
  readonly mcpSignIn: 'agent_terminal' | 'driven_by_10db';
  /** claude.ai connectors exist on this harness (with a ClaudeSubscription kind). */
  readonly claudeAiConnectors: boolean;
  /** A session with no built-in tools (the Linear reporter) may run with no lane sandbox. False refuses the start. */
  readonly toollessRunsUnsandboxed: boolean;
  /** A chat's command that leaves the sandbox goes to the builder's card first. */
  readonly escalatesOutsideSandbox: boolean;
}
export const HARNESS_TRAITS: { readonly [H in Provider]: HarnessTraits };
```

Values for `claude` and `codex` are whatever today's branches decide; task 1 reads each off its site. A row the
inventory marks unclear (`branch-sites.md`, "Unclear") keeps today's two behaviours exactly. Its trait's comment
says what a new harness must decide.

```ts
// apps/daemon/src/environment/launch.ts (task 7a): the harness comes from the caller, never from the account
export interface Launcher {
  session(account: AccountRow, harness: Provider, model: string, accountModels: readonly AccountModelDto[]): SessionLaunch;
  takeover(account: AccountRow, harness: Provider, model: string, accountModels: readonly AccountModelDto[]): TakeoverLaunch;
  /** An account errand: runs on signInHarnessOf(account.kind). */
  probe(account: AccountRow): ProbeLaunch;
  // the rest unchanged
}
// session and takeover refuse a pair harnessRule refuses, before any secret is read, with today's
// AccountLaunchError(CannotBill) (launch.ts:313-319) carrying the rule's `why`, so the runner holds the lane as it does now.

// apps/daemon/src/team/routing-inputs.ts (task 6)
export function routingInputs(
  db: DbReader,
  input: { readonly accountId: AccountId; readonly harness: Provider },
): Pick<ChooseInput, 'profiles' | 'tierOverrides' | 'accountModels'>;
```

```ts
// apps/daemon/src/environment/account-agent.ts (task 7a)
export interface AccountAgent { readonly kind: SupportedAccountKind; readonly harness: Provider } // unchanged
/** Project work: the project's harness on the account. */
export function projectAgentOf(project: Pick<ProjectDto, 'harnesses'>, account: Pick<AccountRow, 'id' | 'kind' | 'label'>): AccountAgent;
/** Account errands: the kind's sign-in harness. */
export function signInAgentOf(account: Pick<AccountRow, 'kind'>): AccountAgent;
// accountAgentOf is removed; each caller takes one of the two.
```

**Where each harness read comes from (task 7a sorts every site into one of three):**
1. **Project work.** It runs a new session for a project: lanes, passes, Plan, chat, errands for a project, and
   the Linear reporter. It reads `projectHarness(project, account)`.
2. **An account errand.** It runs for an account with no project: sign-in, probe, model refresh, MCP sign-ins,
   identity, account cards, outage breaker, agent trial. It reads `signInHarnessOf(kind)`.
3. **An existing session.** It acts on a session that already ran: takeover, read-back, capability coverage of
   a session's servers. It reads the session row's `provider`.

`harnessOf` and `requireHarness` are removed from contracts at the end of task 7b.

## State table: where a project's harness changes (design, not a test list)

"Pair" means (account, harness). A session row records both (`sessions.account_id`, `sessions.provider`).

| Event \ state | Lane with a live session | Lane starting (between the resume decision and launch, across the read-back hold) | Lane queued, next action resumes a session | Lane waiting on the builder's answer | Open conversation | Takeover in a terminal |
| --- | --- | --- | --- | --- | --- | --- |
| Builder changes the main pair's harness or account | runs to its end on its pair | the re-check after the hold (`runner.ts`, today `accountId !== ctl.accountId` → `moved`) compares the pair → `moved`, restarts on the new pair | resume ran on another pair → fresh from the latest handoff (`nextActionOnAnotherAccount`) | answer goes to a fresh session on the new pair | next turn on the new pair; 7b checks the session's pair before resuming, so it starts fresh instead of relying on the failed-resume path (`conversation/explore-engine.ts`) | keeps the session's own pair (`source.harness`) |
| Builder changes only the backup pair | unchanged | unchanged | unchanged | unchanged | unchanged | unchanged |
| Usage-limit move to the backup | as today, lands on `(fallback, projectHarness(fallback))` | as row 1 | fresh when the pair differs | as row 1 | as row 1 | unchanged |
| Move back after the limit resets | lands on `(movedFrom, projectHarness(movedFrom))` | as row 1 | as row 1 | as row 1 | as row 1 | unchanged |
| Builder's move card to another account | lands on `(target, projectHarness(target))` | as row 1 | as row 1 | as row 1 | as row 1 | unchanged |
| A stored pair is no longer allowed (a later release tightens the table) | runs to its end | launches on the kind's first harness; one Inbox item per project names the pair and the rule's `why` | same, fresh when that differs from the session's pair | same | same | unchanged |
| Account archived | as today | as today | as today; its map entry stays, unused | as today | as today | as today |

A pass, an errand (area naming, the Linear reporter) and a Plan session run on the project's pair. An
account's sign-in, probe, model refresh and MCP sign-in run on `signInAgentOf`. The launch itself still refuses
a refused pair (defence in depth), with today's `AccountLaunchError(CannotBill)`. The "no longer allowed"
fallback is in `projectHarness`, so every reader agrees, and the launcher never sees the refused pair. The Inbox
item comes from the runner's start (task 7b), the one place that writes, keyed by project.

## Tracks and tasks

**Two tracks.**
- **Track A** is serial, one implementer per card: 1 → 2 → 3 → 4 → 5. It lands in three pull requests:
  - task 1;
  - tasks 2–3;
  - tasks 4–5.
- **Track B** is 6 → 7a → 7b → 8, one pull request:
  - task 6 starts after task 1 merges. It touches contracts and db, plus `routingInputs` and its three callers;
  - 7a starts after tasks 2–3 merge, because it edits `runner.ts`, `launch.ts` and `chat/hooks.ts` after them;
  - 7b follows 7a;
  - 8 follows 7b.

1. [task-1](2026-12-07-harness-choice/task-1.md): `HARNESS_LABEL`, `HARNESS_TRAITS`. Launch homes, login
   variables, account homes, identity, cards, agent pins and system check (inventory A, F, H, P2–P3).
2. [task-2](2026-12-07-harness-choice/task-2.md): lanes, briefing, the lane sandbox, Plan and reporter
   sessions, pictures (inventory B).
3. [task-3](2026-12-07-harness-choice/task-3.md): chat, trust, radar, questions (inventory C chat rows, E).
4. [task-4](2026-12-07-harness-choice/task-4.md): MCP connect, sign-ins, Linear (inventory D).
5. [task-5](2026-12-07-harness-choice/task-5.md): desktop sites (inventory G), the lint rule, the third-value probe.
6. [task-6](2026-12-07-harness-choice/task-6.md): `HARNESS_RULES`, the project's `harnesses` map, store
   checks, the migration.
7. [task-7a](2026-12-07-harness-choice/task-7a.md): the launcher takes the harness; every harness read is
   sorted into project work, an account errand or an existing session.
   [task-7b](2026-12-07-harness-choice/task-7b.md): the pair compare at resume and at start, moves,
   conversations, the refused-pair fallback; `harnessOf` removed.
8. [task-8](2026-12-07-harness-choice/task-8.md): the Harness section, Billing folded in, e2e.

The branch-site inventory, one row per site with its fix class, is
[`branch-sites.md`](2026-12-07-harness-choice/branch-sites.md).
