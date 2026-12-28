# The builder can delegate card kinds to a coordinating agent

- **Date:** 2026-12-01
- **Amended by:** `decisions/2026-12-25-an-agent-answers-a-card-only-by-the-table.md`, the kinds that can be handed over
  and the answers that stay the builder's

## Decision

Settings › Lane Permissions › Let an Agent Answer for You lets the builder hand three card kinds to a coordinating
agent while they are away (`DelegableCard` in `packages/contracts/src/inbox-delegation.ts`):

- `acceptance`: Looks Done accepts a criterion without proof; Not Needed drops it from the task.
- `try_it`: Works closes the check the builder was asked to try, untried.
- `read_permission`: a plain Read, Grep, Glob or LS card. Allow for Project opens the folder to every later session.
  A card is plain only when it names an absolute path and carries none of `escalated`, `limit`, `grantCall` or
  `secretRead`. A judged read, a limit's and the checkout's secret are never delegated. Nor does an Allow on a
  folder above the secret reach it, whoever answers: the secret's Read keeps a card of its own, which no folder's
  card joins or closes, and only a rule at or under the secret answers it.

The builder picks kinds, one project or every one, and 1, 4 or 12 hours or until they turn it off. The daemon stores
it as the `inbox_delegation` app setting with `until` from its own clock, so it needs no migration. Every read goes
through `readDelegation`, which treats a window past its end as off.

While it covers a card, an answer sent with `x-10db-answerer: agent` to it is applied and stored as
`{ answerer: 'agent', onBehalfOf: 'builder' }`. `isBuildersAnswer` counts it as the builder's (so `acceptedCriteria`
does), the card says "by an agent on your behalf", and the same write posts an Activity notice
(`delegated-answer:<cardId>`). A rule it stores names the agent in `decidedBy`. The watchpoint judge's score still
reads only the builder's own answers.

With delegation off, nothing changes for acceptance and Try it. Read cards now refuse an agent's answer other than
Deny, which they did not before. Feedback, a held Merge and every other permission card stay the builder's.

The call is the builder's only when it sends `x-10db-answerer: builder`, comes from the builder's own window or a
paired device, and carries no `x-10db-skill-version` (`answererOfRequest`). The 10db-task skill sends both its
version and `agent`. `PUT /settings/inbox-delegation` takes the builder's call alone.

## Why

On 2026-12-01 the builder, away from the Mac, asked the coordinating session to answer cards for them. The cards
that lower a bar or open a folder refused the agent, and the agent rightly did not send the builder's header. The
builder needed to hand those kinds over on purpose and see what was done in their name.

Delegation is a stored, visible window and not a header, so an agent can't grant it to itself. Each kind says what
its answer can't undo, as `trust.builder-owns-setup` asks. Judged and secret reads stay out because a judge or
10db's own secret handling sent them to the builder.

Turned down: a separate token for the skill (a follow-up: until then, a raw call with the window's token and the
builder header still counts as the builder), and delegating every card kind (Feedback and Merge end work or ship it).
