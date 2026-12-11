# A repo that turns claude.ai connectors off is obeyed, and 10db says so

- **Date:** 2026-12-10
- **Amends:** `decisions/2026-12-10-a-connector-off-in-claude-code-stays-off.md`

## Decision

When a checkout's `.claude/settings.json` sets `disableClaudeAiConnectors: true`, a Claude plan session there
takes no claude.ai connectors, and 10db says why.

- **What is read.** Only that key, only as the literal `true`, only from `.claude/settings.json`, through the
  safe repo-file reader. A file that is missing, refused or not JSON counts as not set. A session reads its own
  working directory; Settings reads the project's checkout.
- **Which sessions.** Lanes, chats and Plan, Full access included. Each gets a note naming the file and the key.
- **The exception.** The Linear reporter keeps its connector: the builder bound Linear to the project, and the
  repo's setting is about its work sessions.
- **Settings.** Settings › Trust says why on the connectors card and disables its switches.
- **Providers.** Only a Claude plan session has connectors, so API-key, Bedrock and Codex sessions are as before
  and Settings says nothing about the key there.

Still not read: the `deniedMcpServers` key, and `disableClaudeAiConnectors` in the builder's own settings or in
`.claude/settings.local.json`.

## Why

The setting dropped connectors with no note: only a connector that needed sign-in was named, and the connector
probe reads no settings file, so it can't see the key. 10db reads it for every session rather than leaving it to
Claude Code, because a sandboxed session loads no settings file and would keep connectors the repo turned off.
