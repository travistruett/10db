# A running turn is one line and its newest step

- **Date:** 2026-12-28

## Decision

- While a turn runs, its steps stay folded: "8 steps so far", then only the newest step. A click opens them all, and
  the row stays as the builder left it.
- A command's row says the agent's own description of it, and opens to the command and its output. An agent that gives
  none (Codex) shows the command.
- A running command's output is behind its row, like a settled one's.

## Why

The steps used to stay open while they ran, so the builder could watch. In use, a screen of `sed` and `grep` lines
pushed the builder's own message and the agent's words out of view, and told them nothing they could act on. One line
in plain words still says what the agent is doing.
