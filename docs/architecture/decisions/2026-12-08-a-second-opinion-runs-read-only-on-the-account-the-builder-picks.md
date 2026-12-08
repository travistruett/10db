# A second opinion runs read-only on the account the builder picks, and only after Ask

- **Date:** 2026-12-08

## Decision

- The builder asks another model to review a session, poke holes in it or answer a question. The session's agent only
  drafts the brief (`draft_second_opinion`); nothing leaves the Mac until the builder presses Ask in the dialog. Every
  route that edits, asks, cancels or repeats an opinion is builder-only: no agent token reaches them.
- The reviewer runs as its own session on the account the builder picked in the dialog, never on the project's account
  by fallback: a null or vanished account refuses or fails the run. It runs on the explore profile in the read-only
  sandbox with Read, Grep, Glob and sandboxed Bash, and one 10db tool, `finish_second_opinion`. It reads its own context
  folder, plus the project's checkout only when "repository" is ticked. A run ends after 15 minutes.
- The reviewer has no web. A reviewer that could read the repository and also reach the web would be a path for sending
  the repository out, which the builder's tick did not say.
- What is sent is what the builder ticked: the plan, mock-ups, dropped files, repository, diff and conversation. The diff
  leaves out secret files and protected paths, and the card says what was left out.
- Another model's words are data. The turn that asks the session to weigh them fences the verdict, findings and reply as
  untrusted, as Radar's reports are, and the reply is capped at 20,000 characters.
- There is no migration: an opinion is a `second_opinion` item in the asking chat's conversation, updated in place, and
  its reviewer is a conversation owned by `second_opinion` whose owner id is the same id.

## Why

- Sending a project's work to another vendor is a hard limit: it sends data out. The builder's Ask, on an account they
  chose, is the one act that crosses it, so the agent's tool cannot.
- A fallback to the project's account would silently send to a provider the builder did not pick; failing is better.
- The kinds are free text on existing tables, so a new table would add a migration for no query that needs one.
- Provider parity: the asking session may run on any account kind, and the reviewer on any kind that runs a harness
  (Claude plan, an API key, Bedrock, a ChatGPT/Codex plan, OpenRouter). A harness without subagents changes nothing,
  since the reviewer is its own session either way. A Codex reviewer cannot read a PDF, so each dropped file carries a
  text extraction beside it. With one account the dialog offers its models and efforts and says another provider gives a
  more independent view.
