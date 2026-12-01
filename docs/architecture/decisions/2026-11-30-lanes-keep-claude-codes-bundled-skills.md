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
- The task asked for a run on the Claude plan login with those variables unset. A lane can't make that run:
  its sandbox can't reach `api.anthropic.com`, the plan login, 10db's pinned Claude Code or the sandbox root
  the script's nested lane needs. The two runs agree within 5 tokens, and the setting is a restriction Claude
  Code doesn't have, so with no measured saving it comes off. A plan-login run that shows a saving brings it
  back, with that number.
- Provider parity: the option is Claude-only on every Claude account kind (plan, Bedrock, API key); Codex
  lanes never read it.
- `lane-context.ts` still measures the `disableBundledSkills: true` variant, so the next run on any login
  shows whether this should change.
