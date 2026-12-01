# Each default cell names a model tier and an effort, after Claude's model guide

- **Date:** 2026-11-30
- **Supersedes:** `decisions/2026-11-29-the-playbooks-default-picks-follow-claudes-effort-guidance.md` (the default
  cells' minimum scores, the Standard Sonnet-at-medium trial and the unscored fallback rungs)

## Decision

Every default cell of the playbook names a tier and an effort, not a minimum Intelligence score. The tiers and
efforts follow Claude's model guide (https://platform.claude.com/docs/en/about-claude/models/choosing-a-model):
Sonnet (Balanced) for everyday coding and agentic tool use, at high, its default effort; Opus (Capable) for
complex, long autonomous coding, at medium, its default; Fable (Frontier) only where Opus falls short.

`DEFAULT_PICKS` in `apps/daemon/src/routing/playbook-defaults.ts` holds them, and `DEFAULT_CELLS` shows each as a
`tier` setting with its effort.

| Rigor    | Step        | Tier     | Effort | Claude (plan, Bedrock, API key) | Codex (ChatGPT plan)         |
| -------- | ----------- | -------- | ------ | ------------------------------- | ---------------------------- |
| Light    | Implement   | Balanced | high   | claude-sonnet-5-5 at high       | Astra at high                |
| Standard | Implement   | Balanced | high   | claude-sonnet-5-5 at high       | Astra at high                |
| Standard | Review      | Balanced | high   | claude-sonnet-5-5 at high       | Astra at high                |
| Careful  | Plan        | Balanced | high   | claude-sonnet-5-5 at high       | Astra at high                |
| Careful  | Implement   | Balanced | high   | claude-sonnet-5-5 at high       | Astra at high                |
| Careful  | Review      | Capable  | medium | Opus at medium                  | Astra at medium (no Capable) |
| Critical | Plan        | Capable  | medium | Opus at medium                  | Astra at medium (no Capable) |
| Critical | Plan review | Frontier | high   | Fable at high                   | gpt-5.4-pro at high          |
| Critical | Implement   | Capable  | medium | Opus at medium                  | Astra at medium (no Capable) |
| Critical | Review      | Frontier | high   | Fable at high                   | gpt-5.4-pro at high          |
| Critical | QA          | Balanced | high   | claude-sonnet-5-5 at high       | Astra at high                |

- **A default pick is the top model of its tier at its effort, never chosen by score.** The top is the tier's
  dearest current model by list price, at the effort or the nearest one it offers (`pickAtTier` in
  `routing/ladder.ts`). A synced Intelligence score or cost per task changes no default pick. The step's reason
  names the tier and effort: "the playbook's default: the top model of the balanced tier at high effort".
- **A tier the account lacks takes the top model of the next tier down, never a dearer tier** (`tierOrBelow` in
  `routing/pools.ts`). Only an account with nothing below the tier moves up. Codex has no Capable model (Sol and
  Terra are Efficient, Astra Balanced, gpt-5.4-pro Frontier), so its Capable cells run Astra at medium. That is weaker
  than Careful's Astra at high; a Critical step that needs more climbs the ladder.
- **A retry climbs the default ladder** (`DEFAULT_LADDER`, `escalateStep`): Sonnet at high, then Opus at medium,
  high and xhigh, then Fable at high, xhigh and max. Each rung resolves as a default pick does, and a rung that
  resolves to a model no stronger than the step's own (a lower tier, or the same tier at the same or lower effort)
  is passed over. On Codex the climb from Astra at high is Astra at xhigh, then gpt-5.4-pro at high, xhigh and max.
  A step carries `ladder: true` while it runs a default pick, so the climb is never by score. The budget ceiling
  does not hold the ladder, as it never held the role defaults' climb.
- **What still routes by score.** A builder's own cell setting (an Automatic minimum, a tier, the top of a tier,
  one model), a kind's override and a task's own setting work as before. A kind's override competes with the
  default pick, and the stronger result wins. A kind's or task's effort raises or pins the pick's effort. The
  account's tier override replaces a default pick's model in its tier.
- **The unscored fallback rung of each cell is its default pick.** It is what a builder's Automatic or tier
  setting in that cell runs on before a sync. A builder's or kind's minimum, unscored, takes the top of Capable and
  Frontier one effort up, as a minimum above the default did.
- **No default reaches xhigh or max**: the highest default effort is high. Only escalation, a task's effort pin or a
  builder's or kind's setting reaches them.

## Per provider

- **Claude plan, Bedrock and API key** get the same picks. Their models carry the same tiers whichever way the
  account is billed.
- **Codex** takes the same tier at the same effort; the table lists each pick. Where Codex lacks the tier (Capable)
  it takes the top model of the next tier down. Nothing about a default needs a Claude account.

## Why

The minimums were 10db's own numbers, and they drifted whenever scores re-synced. The Standard cells (minimum 32
at medium) were meant to run Sonnet, but Sonnet at medium scores 30.9. So every Claude Standard implement and
review step since 2026-11-29 ran Opus at medium (20 implement, 23 review, none on Sonnet). Plan steps (minimum 45)
always landed on Opus too, and they are about 30% of lane cost. The builder chose to drop scores for the defaults
and follow the guide's tier and effort advice directly. A named tier at a named effort is what the guide
recommends, it is predictable, and a re-sync cannot move it.

Turned down:

- **Retuning the minimums.** That is the same drift problem on the next sync.
- **Changing what a builder's `tier` setting means.** It would have reached settings the builder made on purpose.
  The default pick is marked as the default instead (`defaultTier` on the resolved step, `ladder` on the planned
  step).
