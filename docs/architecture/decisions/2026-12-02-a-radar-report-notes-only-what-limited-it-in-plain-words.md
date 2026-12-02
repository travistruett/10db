# A Radar report notes only what limited it, in plain words

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-30-a-radar-run-is-an-explore-owner-that-files-through-one-tool.md` (its "the
  report header says so" for Codex's search)

## Decision

A report shows a note about its reach only when the account kept the run from the web, and the note says what
that meant for the report in the builder's words (`searchNote` in `packages/contracts/src/research.ts`):

- Bedrock (fetch only): "This account can't search the web, so the report used the pages you gave it and your
  project's files."
- No web: "This account has no web access, so the report used only what you pasted and your project's files."
- A Claude plan or key, and a ChatGPT/Codex plan with web on: no note.

How each account reaches the web, and whether 10db's judge reads it, stays in Settings › Radar, where the
builder chooses accounts. A report doesn't repeat it.

## Why

- The builder read "Searches ran on OpenAI's servers and were not judged. Codex reads files by name only: no code
  search." on a report and said a user doesn't know or care what "not judged" means. A report is for deciding
  what to do about a finding; plumbing on it is noise.
- The claim is no longer true: Codex's web tool reaches 10db's hook and is judged like Claude's (pull request
  #1234). Only a search Codex runs inside its own tool, outside the hook, isn't, and Settings says so.
- Reading files by name rather than searching the code makes a Codex report less thorough but leaves nothing
  the builder can act on from the report. The gap stays a provider-parity follow-up (give Codex runs code
  search), not a line on every report.
- Turned down: keeping a softer Codex line ("can't search the code"). It would sit on every ChatGPT report and
  say nothing about the findings in it.
