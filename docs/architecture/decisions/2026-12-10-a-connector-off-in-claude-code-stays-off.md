# A connector turned off in Claude Code stays off in 10db's sessions

- **Date:** 2026-12-10
- **Amends:** `decisions/2026-11-14-claude-ai-connectors-are-relayed-under-strict-mcp-config.md`

## Decision

A session leaves out the claude.ai connectors the builder turned off for the project in Claude Code's `/mcp`.

- **What is read.** The names in `projects[<the project's own checkout>].disabledMcpServers` of
  `~/.claude.json`, under the path as stored and its real path. A lane's worktree is not the key. The file is
  read as the builder's MCP servers are: when it can't be read, no name comes from it.
- **Which wins.** A connector's switch in Settings › Trust wins over Claude Code's list, either way, as a
  plugin's does. Settings marks a connector Claude Code has off.
- **Which sessions.** Every one that takes connectors: lanes, chats, Plan and the Linear reporter.
- **Providers.** Only a Claude plan session has connectors, so API-key, Bedrock and Codex sessions are as before.

## Why

Claude Code does not offer a connector it has off in a project, and the builder turns things off once. The probe
still starts on a fresh config folder: a session already filters connectors by name, so only the names are
needed.

Not read: the `disableClaudeAiConnectors` and `deniedMcpServers` settings keys, which are settings rather than a
connector turned off in `/mcp`.
