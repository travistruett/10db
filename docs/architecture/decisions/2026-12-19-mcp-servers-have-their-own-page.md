# MCP servers have their own Settings page, at both scopes

- **Date:** 2026-12-19
- **Amends:** [An outside service an agent reaches through MCP is connected from its Integrations card in one click on every provider](2026-11-23-an-mcp-service-is-connected-from-its-integrations-card-in-one-click.md), where the button sits; [The builder's MCP servers run outside the sandbox from home](2026-11-14-the-builders-mcp-servers-run-outside-the-sandbox-from-home.md), where the approval sits

## Decision

Everything about the MCP servers an agent calls is on one page, MCP Servers (`mcp-servers`, All Projects, and
`project-mcp-servers`, This Project), under Agents beside Trust:

- **All Projects:** the Your MCP Servers master switch (the `yourMcpServers` Trust switch, same field), the builder's
  servers with Approve and a switch each, and Sign In for Your Agents: Connect, or the connected state, for Linear and
  Figma per project. Linear has no on/off switch there.
- **This Project:** the project's override of the master switch, a switch per approved server, the claude.ai
  connectors and the repo's `.mcp.json` servers.
- **Trust** keeps every other switch, plugins, the judge, hooks, production systems and approvals.
- **Integrations** lists only what 10db connects to itself, as one list with no group headings: GitHub, Slack, Linear
  and Artificial Analysis. Linear's card has a row per project with how it connects (its API key's workspace, or the
  agent account's MCP sign-in) and the one switch; a project with neither has Connect, which opens its Linear page.
  Figma is not on Integrations: an agent reaches it only through MCP.

No API, permission, approval or stored value changes. Texts that sent the builder to Trust for a server or a connector
say MCP Servers; those for hooks, skills and plugins still say Trust. `?focus=linear` on Integrations finds the Linear
card, and `?focus=figma` there opens MCP Servers.

## Why

The builder had to look in four places for one thing: Trust (both scopes), Integrations and the Linear page, and
could not tell an API key from a sign-in. One page per scope answers "where do I set up an MCP server"; Integrations
then says what 10db signs in to itself, and the Linear page links to MCP Servers for the agent's way. The alternative,
keeping the servers on Trust under a heading, left Trust the longest page in Settings and left the sign-ins apart
from the servers they sign in to.
