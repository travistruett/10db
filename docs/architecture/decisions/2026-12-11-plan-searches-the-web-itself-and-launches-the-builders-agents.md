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
  passes them goes on to auto mode's classifier. On 10db's judge or the rules floor the session still has no web,
  and its prompt says so.
- **Plan launches the builder's agents.** Any agent type not named `tendb-*` is the builder's: a plugin's
  (`<plugin>:<agent>`, from the plugin dirs `setup` brings in) or one of Claude Code's own (`general-purpose` when
  the call names none). `judgeAgentType` (`shape/confinement.ts`) allows it after the same checks as Plan's own
  agents: no `isolation`, a model the account offers, and the launch forced into the foreground. An unknown
  `tendb-*` name is still refused.
- **The builder's agents are confined as the code researcher is.** They read, run commands that are judged and
  sandboxed, and use skills. They reach no MCP server, no Plan tool (`report_finding`, `propose_plan` and the rest)
  and launch no nested agent. A chat judges a subagent's calls as the session's (`chat/confinement.ts`), so a
  builder's agent has the web exactly where the session has it.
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
  sandbox and under the same judge, so confining them as the code researcher is adds no wall Claude Code lacks
  beyond 10db's own coordination: Plan's tools stay with the session and its reviewers.
- **Rejected:** keeping the researcher on auto mode (a second hop and a model call for every look-up, with no limit
  it guards that the classifier misses); letting the builder's agents reach MCP servers (a subagent's MCP calls
  are not routed through the project's servers' broker); refusing plugin agents until each is approved (the
  builder already chose their plugins).
