# A Radar run is an explore-engine owner that files through one tool

- **Date:** 2026-11-30

## Decision

Spec: `~/Agents/notes/10db/specs/2026-11-30-10db-radar-design.md`, "The run".

- A Radar run is a conversation of `ConversationOwnerKind.Radar` on the explore engine, as the Linear reporter
  and a Plan's reviewer are: the owner id is the `ResearchRunId`, one session per run, no resume.
- Its one write is `file_report`, served on `/mcp` only to a Radar run's session. The tool validates
  `FileReportInput`, stores the report and its findings in one write and settles the run `filed`. A refusal
  (zod's message, or a finding that names a project the run does not read) goes back to the agent, and the run
  stays open.
- A turn that ends without a filed report, a stopped or failed session, a start that throws or the 30-minute
  deadline settles the run `failed` with its reason. A restart settles every unsettled run the same way.
- The run reads the first chosen project's checkout, at the project's account, a capable tier and medium
  effort, with Read, Grep, Glob, ToolSearch and the web its account allows. Claude's web tools are judged
  by auto mode, so a run has them only where auto mode runs; Bedrock keeps WebFetch alone; Codex gets live
  search, which runs at OpenAI and is not judged, and the report header says so.
- Knowledge a finding makes uses `SourceKind.Builder` with `via: 'radar'` and the finding's id as the source's
  session id, not a new source kind.
- A report with an open Act or Try finding is one Inbox card that opens it; one with neither is an Activity
  notice; a failed run is a card with its reason.

## Why

The reporter's owner already solves the lifecycle (a session 10db starts, a deadline, a settle, a retire), and a
tool-saved report is the one place the daemon can hold the agent to the schema, including the rule that an Act
needs a primary source it fetched. A new owner kind costs a switch case in three places; a new session kind of
its own would cost a second lifecycle. Reading one project's folder, with the others' baselines inline, is the
simplest cwd the sandbox preparer is known to handle; a scratch folder outside any checkout is unproven with it.
