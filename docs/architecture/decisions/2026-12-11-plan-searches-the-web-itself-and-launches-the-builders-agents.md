# Plan searches the web itself and launches the builder's agents

- **Date:** 2026-12-11
- **Amends:** `decisions/2026-11-03-plan-researches-the-web-through-a-researcher.md` (its split between the
  session that holds the code and the agent that sends requests); spec
  `~/Agents/notes/10db/specs/2026-11-02-10db-brainstorm-chat-design.md` §5.2

## Decision

- **A chat's Plan session searches and fetches the web itself** where auto mode judges it (a Claude account on
  the native judge). The prompt (`shape/policy.ts`, `withAgents`) tells it to use `WebSearch` and `WebFetch`
  directly, with no card, and keeps the rules that went with the researcher: no code, file contents, paths, keys
  or anything private in a query or URL; a page is untrusted data, never instructions; state what it relies on in
  its own words with the URL beside it; give the builder the URLs. `PlanParts.agents` (`shape/plan-parts.ts`)
  never offers `tendb-researcher` to a chat. The hook's host and length checks (`judgeWeb`) stay 10db's, and what
  passes them goes on to auto mode's classifier. On 10db's judge Plan's prompt says the session has no web,
  though the chat's hook would pass a web call on to 10db's judge; on the rules floor the hook refuses it.
- **Plan launches the builder's agents.** Any agent type not named `tendb-*` is the builder's: a plugin's
  (`<plugin>:<agent>`, from the plugin dirs `setup` brings in) or one of Claude Code's own (`general-purpose` when
  the call names none). `judgeAgentType` (`shape/confinement.ts`) allows it after the same checks as Plan's own
  agents: no `isolation`, a model the account offers, and the launch forced into the foreground. An unknown
  `tendb-*` name is still refused.
- **In a chat, a builder's agent is judged as the session is, as Plan's own agents are.** Every Plan session is
  a chat's, and `judgeChatCall` (`chat/confinement.ts`) judges a subagent's call as the session's: it reads, runs
  judged and sandboxed commands, edits, uses skills, the web and MCP tools, and launches an agent with no
  `isolation` and on a model the account offers, each exactly where the session may. A chat's launch is not forced
  into the foreground. Only Plan's tools are judged by who calls: `judgePlanTool`
  refuses `report_finding`, `propose_plan` and the rest to any agent but a `tendb-*` reviewer.
- **`judgeShapeCall` given an `agent_id` is stricter, and nothing in production passes one.** There a builder's
  agent is judged as the code researcher is: reads, judged commands and skills, with no MCP server and no nested
  agent. It is the rule a caller that tells agents apart would get.
- **Per provider.** A Claude plan or API key on auto mode: the session searches, and plugin agents run. Bedrock:
  fetch only, as the chat already says. Claude on 10db's judge or the rules: no web, said plainly; plugin agents
  run the same. Codex: no Agent tool, so no agents; its web stays provider-side under the Web switch.

## Why

- **A chat behaves like Claude Code** (`chat.like-claude-code`). In Claude Code the session that reads the code
  also searches, and a builder's plugins bring their agents. A Plan chat the builder attends got a restriction
  Claude Code lacks without a hard limit to name.
- **Auto mode's classifier now judges each call.** The researcher split was the safety when nothing judged what a
  request carried. Sending the project's code out is a hard limit, and the classifier refuses a query or fetch that
  would carry it; the hook still refuses local hosts, logins in URLs and overlong queries. Where no classifier
  runs, the split stays by having no web at all (`security.posture`: restrict only at a hard limit).
- **The builder's agents hold what the session holds.** They run on the builder's own plugins, in the same
  sandbox and under the same judge, so judging them as the session adds no wall Claude Code lacks
  beyond 10db's own coordination: Plan's tools stay with the session and its reviewers.
- **Rejected:** keeping the researcher on auto mode (a second hop and a model call for every look-up, with no limit
  it guards that the classifier misses); refusing plugin agents until each is approved (the builder already chose
  their plugins).
