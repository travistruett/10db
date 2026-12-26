# 10db reads nothing from agent-os

- **Date:** 2026-12-24
- **Supersedes:** `decisions/2026-12-14-agent-os-words-reach-knowledge-only-when-the-builder-takes-them.md`

## Decision

10db has no link to the builder's agent-os folder. The folder setting in Settings › Agent Skill, its routes,
`TENDB_AGENT_OS_FOLDER`, the minute check, the Activity line about differences and the agent skill's
`principleDifferences` are gone. The routes leave the API, so `PROTOCOL_VERSION` goes from 19 to 20.

- **Principles already in Knowledge stay**, those taken from agent-os included, and are edited in Knowledge like
  any other.
- **A difference card an earlier version left open was closed** at each start of 0.14.0, whose sweep of old
  cards has since been removed.
- **Instructions that import a file from agent-os still work:** a session follows an `@path` import wherever it
  points, and that never depended on this link.

## Why

agent-os is one person's private setup, and 10db is for anyone building a project: a setting for a folder nobody
else has is noise to them. A general "principles from a file" import was turned down because nobody has asked for
one, and Knowledge already takes principles from the app, the API and the builder's own Claude Code.
