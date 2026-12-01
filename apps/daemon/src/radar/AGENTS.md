# apps/daemon/src/radar

- A Radar run (spec `docs/superpowers/specs/2026-11-30-10db-radar-design.md`, decision
  `decisions/2026-11-30-a-radar-run-is-an-explore-owner-that-files-through-one-tool.md`) is an explore-engine owner
  of `ConversationOwnerKind.Radar`. `runs.ts` is the lifecycle (start from Research It, the 30-minute deadline,
  settle once, recover a restart's orphans), `owner.ts` the session (`radarHooks`: baselines, the packed Knowledge
  and the report rules as the first message), `judge-call.ts` its PreToolUse (reads and web as a Plan session's
  are judged; everything else refused), `launch.ts` the capable-tier launch, `search-mode.ts` the pure account to
  web table.
- The first line of a run's first message is `radarStarterLine(input)` (`Radar run: <first 60 characters>`); the
  fake adapter's script book keys on it.
- `file_report` is `RadarSessionTools.fileReport`, served by `mcp/server.ts` to a Radar conversation only. A
  report naming a project the run does not read is refused so the agent can fix it.
- `triage.ts` is the finding's actions: each makes its record (a Board task through `createTask`, a decision or a
  principle with `via: 'radar'`, a Plan chat) and then moves the finding in its own write; a finding that is not
  open or discussing is a 409. `finding-text.ts` renders the finding as the task's Markdown and holds
  `findingTaskDefaults`, the one place a task's title, criteria and area come from when the builder changes none.
- A report's Inbox card or Activity notice is `report-notice.ts`; the card closes once no Act or Try finding is
  open.
- A finding's size is research output, so it only raises a task's rigor: Core makes it Careful when the project's default is lower; every other size leaves the default alone.
