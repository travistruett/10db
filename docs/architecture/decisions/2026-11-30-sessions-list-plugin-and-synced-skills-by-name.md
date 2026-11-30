# 10db's sessions list plugin and synced skills by name

- **Date:** 2026-11-30

## Decision

A lane's and Plan's Claude session passes Claude Code's `skillOverrides` in its inline settings
(`listingSettings`, `apps/daemon/src/sessions/claude-query-options.ts`):

- every skill of a plugin the session loads, installed or synced from claude.ai, is `name-only`, keyed
  `<plugin>:<skill folder>` (`pluginSkillsByName`, `sandbox/setup-dir.ts`);
- every skill synced from claude.ai (`~/.claude/skills/synced/<name>`) is `name-only`, under
  `anthropic-skills:<name>` and under its bare name unless one of the builder's own skills holds it
  (`setupSkillOverrides`, `session-setup/skill-listing.ts`);
- the builder's own `skillOverrides` from `~/.claude/settings.json` win over both, all but `on`; a bare name
  is also carried as `yours:<name>`, the name a builder skill has in a 10db session.

10db's harness skills, the repository's skills and the builder's own skills keep their descriptions. A Full
access chat and a takeover are the builder's own Claude Code and get no overrides.

Plugins synced from claude.ai (`~/.claude/plugins/synced/<plugin>`) are listed in Settings › Trust beside the
installed ones, id `<name>@claude.ai`, each switchable. A lane and Plan set `syncClaudeAiPlugins: false` and
load the synced plugins through 10db's setup dir as they load installed ones, so a switch turns one off. The
lane sandbox opens `~/.claude/plugins/synced/<plugin>` as it opens an installed plugin's version folder.

## Why

- A skill's description is sent on every call; its body only when it is used. The builder's plan-login
  measurement put the Figma plugin's skills at about 2.9k, the synced skills at about 3.5k and the other
  plugin skills at about 1k, on every lane call, with almost none of them called.
- Name-only keeps each skill invocable, so a lane that needs `docx` or a Figma skill still gets its body.
- Inline settings reach only 10db's sessions; the builder's `~/.claude/settings.json` is never written.
- Synced plugins could not be switched off one by one: Claude Code's sync is all or nothing. Loading them
  through the setup dir uses the switches every other plugin has.

## Provider parity

- **Claude plan, Bedrock, API key:** the same; `skillOverrides` is a Claude Code setting, not an account one.
- **ChatGPT/Codex plan:** Codex's skill configuration has no name-only form, so a Codex lane lists the
  plugins' skills with their descriptions. Settings › Trust says so; a follow-up closes the gap if Codex
  adds one.

## Not verified here

Community reports say some Claude Code versions ignored `skillOverrides` for plugin-namespaced keys. The
builder's next `measure:lane-context` run, which now measures the setup both as Claude Code loads it and as a
10db session lists it, shows whether the pinned Claude Code honours them.
