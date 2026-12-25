# Agents reach every action but four groups

- **Date:** 2026-12-25
- **Supersedes:** `decisions/2026-12-01-the-agent-skill-reaches-only-the-routes-it-names.md`
- **Amends:** `decisions/2026-12-03-settings-that-widen-what-agents-may-do-are-builder-only.md` (its lists become
  entries of one table), `decisions/2026-12-12-the-agent-skill-may-start-live-evals-within-the-cap.md` (the allowlist
  it names is that table)

## Decision

An agent may do in 10db what the builder can do in its window, except four groups that stay the builder's:

- sign-ins and secrets;
- who can reach this Mac, or answer for the builder;
- what loosens agents' limits, spends more or sends more out;
- approvals meant for the builder.

`apps/daemon/src/api/actions/` holds one table, `ACTIONS`, with one entry for every route the daemon serves: a name, one
plain line, who may do it and, for the builder's, why. Who is one of:

- **agent**: an agent may.
- **partly**: an agent may, but the entry's `yours` names what it may not send, and a body that does is refused whole.
- **ask first**: it takes something away that is hard to get back. An agent's first call changes nothing and answers
  409 with what would go and a code; the same call with the code in `x-10db-confirm` does it. A code is good for ten
  minutes and once, for that method, path, query and body, and only while what would go is unchanged. It is spent
  before the action starts, and codes live in memory, so a restart forgets them and the agent asks again.
- **builder**: only the window's or a paired device's call, sent with `x-10db-answerer: builder`.
- **window**: how the window works inside, which is no action at all.

The gate in `api/app.ts` asks the table once per request, for every route Hono matched. A caller without the builder's
header is an agent whatever token it holds. A route with no entry is refused to agents, and `render-reads.test.ts` fails
until it has one. `GET /actions` lists the table and `GET /actions/:name` gives one entry with the schema of its body and
query, which are the ones the route parses with. Nothing is stored about a refused call.

An open action does none of the builder's by another road. For an agent, closing a Workbench pass signs no page off;
in a project that holds its work for the builder, nothing merges into the base (a session's merge, a close or a batch
that lands with no pull request); a change to a project's hazards adds and never takes off; the judge is not switched
off, since it decides the limits too; and a task links only to paths in its project's repository.

What an agent writes where the builder writes (a session, a task's thread, a page's first message) is stored under a mark
(`fromAgent` in `packages/contracts`), and everything that reads the builder's word asks for it: a sign-off, a plan's
citations, a standing rule. A turn holds the builder's messages or agents', never both. No call of an agent's starts or
goes on with a turn that has Full access, whether it writes there itself, answers what the session asked, or presses what
has 10db write there (`refuseAgent` and `conversation/agent-starters.ts`). An answer an agent gets leaves out sign-in
links and what `trims` names.

Every account kind behaves the same: the table is about the caller, not the model behind it.

## Why

- Agents kept meeting routes nobody had thought to allow, so the builder did by hand what they had asked an agent to do.
  A list of what is refused, with a reason, is short; a list of what is allowed is never finished.
- One table replaces three lists that could disagree: what the skill may call, what it may not, and which settings only
  the builder changes.
- A second list of names and schemas for agents to read would drift from the routes. This one is the gate, so it can't.
- Turned down: asking the builder before a hard-to-undo action. A task that stops to wait on the builder is a bug; the
  first call makes the agent read what it is about to lose, which is what such mistakes lack.
- Turned down: opening everything and trusting the sandbox. An agent that can loosen its own limits, or approve its own
  plan, has none.
