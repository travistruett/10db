# Radar: standing research that turns into work

Mockups: `2026-11-30-10db-radar-mockups.html` beside this file. Status: designed; M1 and M2 are being built.

## Brief

**What changes for the builder.** A Radar item in the rail's top group, after Sessions. It holds standing
research topics and one-off checks. One **Research It** box takes a link, a pasted research report (a
Claude web or Deep Research export) or a plain question, checked against the projects the builder picks. A
**topic** runs on a schedule. Each run files a report of findings. One click turns a finding into a Board task, a Knowledge
decision (including "not doing this, because…") or a principle, or opens a Discuss session. The task keeps a
"Why this exists" trail back to the finding.

**What it buys.** Research stops dying in temp folders. A report shows only what changed since the last one,
and each finding is judged against the project's real files.

**What could go wrong, and how we'd know.**
- Noise: a topic's findings acted on ÷ findings shown is on the Radar page.
- Fabricated sources: an Act finding must cite a primary source the run fetched. The `file_report` schema
  refuses it otherwise.
- Spend: a cap per run, and the run counts as 10db's own work under the daily ceiling.
- Private code in search queries: the judge reads Claude's web calls as it does any outbound call, and Codex's
  web tool calls through the hook too; Settings › Radar says how each account reaches the web. A report notes
  only what limited it, in plain words (`decisions/2026-12-02-a-radar-report-notes-only-what-limited-it-in-plain-words.md`).

**Calls the builder might disagree with.**
- One global rail item with a project filter.
- Quiet by default: an Inbox card only when a scheduled report has something to act on.
- "Not doing this" asks for a reason and becomes a decision.
- Reports live in 10db's database, not in the repository.

**Needed from the builder.** Nothing; approved 2026-11-30, merge on green.

Sizes: M1 Feature, M2 Feature. Nothing is Core: the run is read-only on the repository, and its one write
goes through a tool into 10db's database.

## Concepts

- **Projects and target.** A run or topic names the projects it reads: one, several, or All projects (a
  multi-select with All at the top, defaulting to the project selected in the rail). Its Knowledge
  **target** follows from that: one project is that project's scope, and two or more, or All, are the
  builder-wide `you` scope (the same `KnowledgeTarget` Knowledge uses, minus areas). "Everywhere" is the
  label for the `you` target, not a separate choice. All means every active project at run time.
- **Topic** (`research_topics`). A standing question with:
  - its **projects** (as above)
  - an **objective** (what the builder wants to be true)
  - **measures** (free text in M2)
  - **reads** (paths in the project the run starts from)
  - **exclusions**
  - **sources** (each URL `primary` or `lead`)
  - a **rhythm**
  - an optional **account**, **cap** and **tell me** override
  - a **paused** flag
- **Run** (`research_runs`). One execution, made by a topic on its rhythm, by Run Now, or by Research It (its
  input is the box's text: a link, a pasted report or a question, up to 100k characters; the run's agent works
  out which). It records:
  - the trigger and input
  - the projects it read
  - the account
  - its state: `queued`, `running`, `filed`, `failed` or `cut_short`
  - start, end, tokens and dollars
  - the session that ran it
  - its search mode: `web`, `codex_live` or `fetch_only`
- **Report.** What the run filed through `file_report`, stored on the run:
  - `brief`: one paragraph, at most 1,200 characters
  - `findings[]`
  - `claims[]`: the ledger the next run reads, each `{ claim, url, seenAt }`
  - `setAside[]`: each `{ title, reason: already_decided | not_in_stack | single_source | other, note }`
- **Finding** (`research_findings`, one row each, so triage state and links live on the row). Fields:
  - `verdict`: `act`, `try` or `watch`
  - `title`
  - `lenses`: any of `ux`, `security`, `cost`, `speed`, `reliability`, `flow`
  - `size`: `small`, `feature` or `core`
  - `confidence`: `high`, `medium` or `low`
  - the four cause-and-effect fields: `whatChanged`, `whereItTouches`, `ifYouDo`, `ifYouDont`
  - `nextStep`
  - `evidencePaths[]`
  - `projectId`: the project it suggests, optional
  - `sources[]`: each `{ url, title, kind: primary | lead | yours, date? }`

  Its triage state is one of:
  - `open`
  - `tasked` (task id)
  - `decided` (decision id)
  - `principled` (principle id)
  - `discussing` (chat id)
  - `not_doing` (decision id and an optional `reopenWhen`)
  - `watching` (`until`, M2)
- **The rule** (zod refine on `file_report`'s input): an `act` finding has at least one `primary` source. A
  refused call returns the reason to the agent so it can fix and file again.

## The run

- A session 10db starts on its own, read-only on the repository, with web tools on. It follows the existing
  "a session 10db starts whose result is saved through a tool" pattern (the integration map names it).
- It works in the project's folder when it reads one project. When it reads several it works in a scratch
  folder under 10db's data directory and has their baselines in its first message.
- **Its first message** carries:
  - the objective, or the Research It text
  - the **baseline** the daemon collects for each project it reads, bounded: the root instructions file,
    manifests (`package.json`, `pyproject.toml`, `Cargo.toml`), `.mcp.json` and `.codex/config.toml` when
    tracked, the topic's `reads` paths, and the top-level folder list; and, from M3, what the builder is working
    on: the project's active goals (title and outcome) and its open Board tasks (titles, newest first, at most
    30), about 4,000 characters, presented as data because imported titles are untrusted
  - the packed Knowledge for the target (as `knowledge/brief.ts` packs a principles brief)
  - in M2, the last report's claims, the open Watch findings and the `not_doing` findings with their
    `reopenWhen`
- **Its one write** is `file_report`, a tool only a Radar run has. Filing ends the run.
- **When it stops early:**
  - A run that hits its cap or time limit (30 minutes) without filing is `cut_short` if a partial report was
    filed, else `failed`, with the reason on the run.
  - A run that ends without a call to `file_report` is `failed`.
- **Account:** a project's run uses the project's account. An Everywhere run uses Settings › Radar's account
  (M2; in M1, the first Claude plan account, else the first account). It counts as `selfStarted` for the
  daily ceiling.

### Per provider

| Account | Search | Report header |
|---|---|---|
| Claude plan, Claude API key | WebSearch and WebFetch, judged | none |
| Claude on Bedrock | WebFetch only. Claude Code has no WebSearch on Bedrock (code.claude.com/docs/en/amazon-bedrock). | "This account can't search the web, so the report used the pages you gave it and your project's files." |
| ChatGPT / Codex plan | `webSearch: 'live'` for this session only | none |

M2 fixes `sessions/capabilities.ts`, which reports web search for Claude on every account kind, so Bedrock
reports none. A Tavily or Exa key for accounts without search is a later milestone.

## Triage (M1)

Each action writes in one transaction and moves the finding's state.

- **Make a Task.** Creates a Board task in the finding's project (a picker when the target is Everywhere,
  preselecting `projectId`). The body is the finding rendered as Markdown (four boxes, next step, sources). The
  size is the finding's size. The task carries a link to the finding, and the task drawer shows "Why this
  exists": topic or link, then report, finding, who made the task and when. A lane's brief includes the finding.
- **Not Doing This.** A reason (required) and "raise it again when" (optional). Writes a decision at the
  run's target: the question is the finding's title, the choice "Not doing this", the rationale the reason,
  and the source kind `research_finding`.
- **Keep as Principle.** Writes a principle (kind `belief` by default, `heuristic` selectable) at the
  run's target with source `research_finding`. Knowledge's provenance drawer links to the finding.
- **Discuss.** Starts a Plan session in the finding's project whose first message names the finding (as
  Goals' Discuss does). The finding moves to `discussing`.

## Screens

- **Radar home** (`/radar`). The panel lists:
  - All, and Ready to Read (reports with an open finding, unread)
  - topics grouped as Across projects, then each project (M2)
  - One-off checks (Research It runs)

  The title row holds only the title and the scope; page controls go in `PageIntro`. The content has:
  - the intro, with New Topic (M2)
  - the Research It box: a multi-line field ("Paste a link, a research report, or just ask a question"), a
    Check Against multi-select (All projects, then each project), a line saying where findings will go, and
    Research It. Track This on a one-off report makes it a topic (M2).
  - Ready to Read
  - the Topics table (M2)
- **Report** (`/radar/runs/$runId`):
  - the intro: duration, cost, account, sources read, search mode, then Discuss and Run Again
  - the brief and a tally of the verdicts
  - each Act finding in full with its four boxes, sources and actions
  - Try and Watch findings as compact rows that expand
  - Set aside folded
  - a run that is still running shows its state and the session link
- **Task drawer:** a "Why this exists" section when the task came from a finding.
- **Inbox:**
  - A Research It run posts one notice when its report is filed, with Read Report.
  - A scheduled run posts one only when it filed an Act or Try finding, or always when tell me is `every`.
  - A failed run posts one with the reason.

## M2

- **Topics:** create, edit, pause and delete, plus Run Now.
- **New Topic** is a conversation on the left with the topic brief on the right, filled as the builder
  answers. It reads the setup before its second question and proposes measures, reads and sources. The brief
  is editable directly, so the conversation is never the only way to set a field. First run is Run Once Now
  before saving.
- **Rhythms:** daily, weekly (weekday), every two weeks, monthly (day), each at a local time.
  - One daemon timer (`clock/timer-at.ts`) wakes at the next due topic and re-arms, like
    `backups/scheduleNightlyBackup`.
  - A topic due while the daemon was down runs once at start.
  - Pause Radar stops all of them.
- **Delta:** the run reads the topic's last report claims, its open Watch findings and its `not_doing`
  findings, and is told to report only what changed. A run with nothing new files an empty report whose
  brief says so (quiet), and sends no card.
- **A topic's projects** use the same multi-select as Research It.
- **Settings › Radar:**
  - Pause Radar
  - the account for Everywhere topics
  - the cap per run in tokens (300k); no dollar cap, since usage reports no cost
  - Tell me (only when there's something to act on, or every report)
  - a read-only search status per account
- **Reports are searchable:** knowledge search covers finding titles and report briefs.
- **The Bedrock capability fix** above.

## M3

- **On-release rhythm.** A topic can watch a GitHub repository's latest release or an npm package's latest
  version instead of a time of day. It is checked daily or weekly at a time, and runs when a release of at least
  its Count (any, minor or major; a version that is not semver counts as any) is out. The first check records the
  current version and does not run. One run covers every release since the last version a run covered, so a
  release that does not count leaves the seen version alone. The run's first message names the range and the
  releases page, both built by 10db; the release notes are fetched by the run like any page. A feed that is down
  or rate-limited is logged and tried again at the next check, and the topic page shows the last version seen and
  when it was checked. The check runs in the daemon and is the same on every account.
- **Starters.** New Topic offers six: Claude Code releases, Codex releases, Agentic coding practices, Dependency
  watch, Stack best practices and Model news. Each opens New Topic with the brief filled.
- **Discuss Report.** A filed report has Discuss Report beside Track This: a Plan chat about the whole report,
  which reads it with `get_radar_report`. It changes no finding's state.
- **What the builder is working on.** A run's baseline carries the project's active goals and open tasks, and
  the report rules ask a finding that bears on one to name it by title in "Where it touches", with Act findings
  that touch an active goal first.
- **The leave guard** keeps one report per field, and Save Topic names a field that is unsaved.

## Later (not built)

Payoff checks against measures, a Tavily or Exa key, a Slack digest, Linear links, and a roll-up across topics.
