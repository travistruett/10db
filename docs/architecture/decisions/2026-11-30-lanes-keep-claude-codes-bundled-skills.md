# Lanes keep Claude Code's bundled skills

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-29-lanes-start-without-the-tools-and-skills-they-cannot-use.md`

## Decision

A lane no longer sets `disableBundledSkills: true`. Its inline settings carry `includeGitInstructions: false`
only, and Claude Code's bundled skills reach the lane as they reach the builder's own Claude Code. Everything
else in the amended decision stands.

## Why

- The amended decision left the bundled skills out to save about 2.2k tokens a call. That figure was Claude
  Code's count of the skill listing, not a measured difference between two starts.
- `measure:lane-context` (`apps/daemon/scripts/lane-context.ts`) measures the difference: one start with the
  setting and one without, all else equal. Two runs both found that turning the bundled skills off makes
  the start bigger: a saving of -4,005 tokens in the research note's table and -4,010 in a later run. Both
  runs had `CLAUDE_CODE_USE_BEDROCK=1` and `ANTHROPIC_DEFAULT_*_MODEL` set.
- The same measurement on the Claude plan login with the Bedrock variables unset (2026-11-30, run in 10db-8d;
  log `~/Agents/scratch/10db/2026-11-30/lane-context-allowread.txt`, row "disableBundledSkills: true") gives
  -4,008 tokens, and a second run gave -4,256. So turning the bundled skills off adds about 4k to a start on
  the plan login too, as on Bedrock. The setting is a restriction Claude Code doesn't have, and no login
  shows it lowering the start, so it stays off.
- Provider parity: the option is Claude-only on every Claude account kind (plan, Bedrock, API key); Codex
  lanes never read it.
- `lane-context.ts` still measures the `disableBundledSkills: true` variant, so the next run on any login
  shows whether this should change.
