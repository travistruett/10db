# apps/daemon/src/radar

- A Radar run (spec `~/Agents/notes/10db/specs/2026-11-30-10db-radar-design.md`, decision
  `decisions/2026-11-30-a-radar-run-is-an-explore-owner-that-files-through-one-tool.md`) is an explore-engine owner
  of `ConversationOwnerKind.Radar`. `runs.ts` is the lifecycle (start from Check, the 30-minute deadline,
  settle once, recover a restart's orphans), `owner.ts` the session (`radarHooks`: baselines, the packed Knowledge
  and the report rules as the first message), `judge-call.ts` its PreToolUse (reads and web as a Plan session's
  are judged; everything else refused), `launch.ts` the launch: the run's own model and effort, else a chat's default for the account (`conversationRun`), `search-mode.ts` the pure account to
  web table.
- A one-off check may name its account (`StartResearchRunBody.accountId`, stored on the run at start): it is billed there, ahead of
  the topic's and Settings › Radar's choice (`radarAccountOf`), and an account that does not exist is refused with an `InvalidError`.
- The first line of a run's first message is `radarStarterLine(input)` (`Radar run: <first 60 characters>`); the
  fake adapter's script book keys on it.
- `file_report` is `RadarSessionTools.fileReport`, served by `mcp/server.ts` to a Radar conversation only. A
  report naming a project the run does not read is refused so the agent can fix it.
- `triage.ts` is the finding's actions: each makes its record (a Board task through `createTask`, a decision or a
  principle with `via: 'radar'`, a Plan chat) and then moves the finding in its own write; a finding that is not
  open or discussing is a 409. `finding-text.ts` renders the finding as the task's Markdown and holds
  `findingTaskDefaults`, the one place a task's title, criteria and area come from when the builder changes none.
- Archive (`triage.ts` `archiveRun`, `POST /radar/runs/:id/archive` and `/unarchive`) hides a settled one-off check (`topicId === null`; a topic's or a running run is a 409) from `GET /radar/runs`, so the rail and Home leave it out; detail and search still return it. Archiving closes a report card an earlier version left open (`closeRunCard`). Nothing is deleted.
- A run's end is an Activity notice, never a card (`report-notice.ts`): nothing waits on the builder, since Radar
  lists the report to read. The body of "Report ready: <name>" opens with the counts (`reportCounts`, "1 to act on"),
  then the brief (without the first sentence when the name is that sentence). A report card left open by an earlier version is
  closed when its findings are all acted on (`clearRunCard`) and by the notice sweep at the next start.
- A finding that asks for a package version the project already has is settled as `done` with no agent
  (`already-done.ts` is the pure check, `done-findings.ts` reads the project's npm manifests hourly and at the start).
  It only settles an untouched finding whose words name one package and one version; anything less clear stays open.
- A finding's size is research output, so it only raises a task's rigor: Core makes it Careful when the project's default is lower; every other size leaves the default alone.
- A topic (`topics.ts`) is a draft until saved. A draft starts no chat: `conversation()` (`POST /radar/topics/:id/conversation`,
  once, 409 for a saved topic) creates a Plan chat in its first project, links it and titles it, then sends the first message,
  whose first line is `New Topic draft` (`topic-draft.ts`; it asks for at most three suggestions and a field written only after
  the builder agrees). A starter or Track This fills the draft itself; `get_topic_draft` and `update_topic_draft` are offered only to the chat
  linked to a draft (`isTopicDraftChat` in `mcp/server.ts`, and the handlers check it again). A topic run is a
  Radar run with a `topicId`: its first message adds the topic's brief and, inside the untrusted fence, the last
  report's claims, open Watch findings and `not_doing` findings (`topic-message.ts`), and the topic's `reads` join
  each baseline.
- `schedule.ts` is one timer at the earliest `nextDueAt` of an active topic; `rhythm.ts` is the pure next-due rule.
  A topic due at daemon start runs once and its next time moves on from now. A topic whose run is still going is
  skipped; one held by the project's daily ceiling tries again the next day at its time (decision
  `decisions/2026-11-30-a-scheduled-radar-run-is-held-by-the-daily-ceiling-and-runs-once-after-a-restart.md`).
- A run's cap counts the session's uncached input, cache writes and output tokens as the engine reports them
  (`ExploreLaunch.usage`), and stops the run past the topic's cap, else Settings › Radar's. There is no dollar cap.
- A Radar run's conversation is readable through `/conversations/:id` (state, items and live) so a report can show
  it; it still takes no message.
- `read-paths.ts` refuses a topic's reads (and `judge-call.ts` a run's Read, Grep and Glob targets) that name a key, credential or
  secret file or git's own files; a broad Grep is allowed.
- A Radar run's reads are checked by name, not by content: `read-paths.ts` (`targetRefused`) refuses a literal path
  or a glob that can reach a key, credential or secret file (a glob that is not broad is matched, ignoring case and
  with dot names, against one sample of each kind; a broad glob is every segment wildcard-only or literal, such as
  `**` or `src/**`; extglob syntax is refused). A Grep `glob` is judged piece by piece (`globPieces`), as Claude
  Code hands each piece split on whitespace and top-level commas to ripgrep as its own `--glob`. A glob overrides
  .gitignore in ripgrep, so even `*.json` is refused (it reaches a gitignored `credentials.json`); the run is told
  to filter by Grep's `type`, which keeps .gitignore and is not judged. Cloud JSON credentials (service accounts,
  `*-adminsdk-*`, ADC, OAuth client secrets, `.credentials.json`) are sensitive names. Codex reads files through a shell by name only
  (`shell-reads.ts`): one simple command of `cat`, `head -n N`, `tail -n N`, `ls -la1` or `wc -lwc`, over relative
  paths with no glob characters. Codex searches the project with the baseline, which carries each project's key
  files. A denylist of shell arguments cannot be made safe (a flag, a glob or a `rev:path` argument reaches one more
  way each time), so grep, find, sed and git are not on the list. Residual: a broad Grep with no path can still
  match lines inside a tracked key file. The web call that could carry it out is judged on both: Codex's web tool
  (`web__run`, `webrun` to the hook) reaches the hook as a `WebFetch` per page and a `WebSearch` per query (`codex-web-call.ts`), shape-checked
  by `judge-call.ts` and then read by 10db's judge (`webJudge` in `owner.ts`, `createHookJudge`; with no judge the call is refused), where Claude's
  runs have auto mode's classifier. Residual: a search Codex runs as its own `webSearch` item, with no hook call, is not judged.
- An on-release topic (`TopicEvery.OnRelease`, M3) is checked on its daily or weekly schedule by `topics.ts`
  (`checkRelease`, in the background, never twice at once for one topic). `release-feed.ts` reads the public feed
  (GitHub `releases/latest`, npm `/latest`) through `outboundFetch` and keeps only a version that matches
  `RELEASE_VERSION`; `release-check.ts` is the pure rule (seed, run or none by the last version seen, the latest and
  the topic's level) and builds the run's fixed "New releases" line and its releases URL from the name, never from the
  response. The first check seeds without running; `releaseSeen` and `releaseFrom` are written once the run has started
  (`topic-message.ts` `releaseLines` reads them for the first message), so a held, busy or failed start leaves them
  alone. A saved release topic's first check is at once.
- A run's baseline also carries "What the builder is working on" (`baseline.ts` `workingOnText`, `readWorkingOn`): the
  project's active goals and its open Board tasks (newest first, at most 30) from narrow `@10db/db` reads
  (`listActiveGoalLines`, `listOpenTaskTitles`), about 4,000 characters, fenced as data because Linear-imported titles are
  untrusted. The report rules (`first-message.ts`) ask a finding that bears on one to name it in "where it touches".
- A report names itself (`name`, at most 8 words, in the rules) and a finding may carry a proposed principle or decision
  (`principle`, `decision`), which `fileResearchReport` stores as `proposed_principle` and `proposed_decision`. The builder's
  rename (`PATCH /radar/runs/:id`, `triage.renameRun`) is the same `name` column, which a later filing never replaces.
  `POST /radar/findings/:id/decision` records a decision the run proposed (state `decided`), as `principle` does a principle.
- Discuss (`triage.ts` `discuss` on a finding, `discussReport` on a report; `POST /radar/findings/:id/discuss`,
  `POST /radar/runs/:id/discuss`) opens an ordinary chat (no Plan; the model is the chat default, and the builder's chip
  changes it) and starts no turn: the app sends the setup (which finding or report, the `get_radar_finding` or
  `get_radar_report` tool that labels the text untrusted, `chat/tools.ts`) in front of the builder's first question, so the
  chat waits for them. A finding keeps its discussion in `chat_id` and a report in `discussion_chat_id`; while that chat
  exists and is not archived, Discuss returns it and makes no second. Discuss Report changes no finding.
  `get_radar_report` returns the whole report the page shows (`finding-text.ts` `untrustedReportBlock`): the brief,
  every finding, the set-aside items (the page's Filtered rows) with their reasons and notes, and the claims.
- New Topic's recommendations (`GET /radar/recommendations?project=`, `recommendations.ts`) are release watches for the
  frameworks a project's tracked manifests (`package.json`, `pyproject.toml`, `requirements*.txt`) depend on, matched
  against the fixed `recommend-table.ts` by `recommend.ts`: runtime before dev, table order, five at most (the account's
  agent releases take one place), minus what a saved topic already watches. No agent, no lookup, no cache. A draft
  started from one (`recommendation` on the draft body) is filled by `recommendedWatch` in `starters.ts`.
