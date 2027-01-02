# 10db logs its own friction and proposes tasks for it

- **Date:** 2026-12-29
- **Amended by:** `decisions/2027-01-01-a-card-says-what-went-wrong-before-it-asks.md`, File and Start also starts what it files

## Decision

Each project has a friction log in 10db's own database (`friction_entries`), on until the builder turns it off
in Settings › Planning (Log 10db Friction, the app setting `friction.log.<projectId>`). Code:
`apps/daemon/src/friction/`.

**What goes in.** A finished call of a lane or a chat that was refused by anyone but the builder, or a failed
command whose output says the sandbox stopped it; and a session's own one-line note (`note_friction`, in lanes
and chats), which returns at once and opens no card. A repeat counts up on the same entry. A chat's change held
while the builder chooses where it goes, or while the chat moves there, is 10db working as meant and is not
logged.

**What is never recorded.** No command line, path, tool input or output, and no refusal's reason or summary. An
entry 10db writes by itself is fixed words around the tool's name, or a command's program and, for a few
programs, its subcommand, each only when it reads as a plain name. A note is one line of at most 280
characters; one that matches the outbound secret patterns, or holds an address with a password, is not kept,
and the refusal names the pattern, never the match. Model-written proposals pass the same check.

**The review.** Each night, after the local backup, one question on the project's own account reads up to 50
unreviewed entries (most repeated first) with the open and recently finished tasks' titles. It answers at most
three proposed tasks and which entries are fixed, already filed or noise. The proposals go in one Inbox card
that only the builder can answer, each with how often it happened, counted from the rows. File to Icebox makes
parked tasks; Not Now drops them for good. Nothing starts. No new entries, a card still open, the log turned
off or an account that can't take a question means nothing is asked. A declined or unreadable reply changes
nothing.

**What comes back.** An entry the review never named, took as fixed, or filed as a task since done goes back to
the review when it happens again. One left unfiled or called noise stays settled.

**Other projects.** The same feature, kept on this Mac: nothing is sent from one project to another, and
nothing leaves the Mac but the review's question, to that project's account. For a project that is not 10db's
own, the review counts a fault only 10db could fix as noise.

**Providers.** The same on a Claude plan, Bedrock or an API key, and Codex: capture reads the neutral tool-call
view, both tools are 10db's MCP server, and the review uses the one-shot project question.

## Why

Problems met while working were filed only when the builder asked. Logging what the daemon already sees, plus a
note a session can leave without stopping, finds them without asking anyone; a nightly batch keeps the cost to
one question and the Inbox to one card.

Turned down: a model reading transcripts (cost, and it would read file contents); keeping the command line and
scrubbing it (a scrubber misses shapes, and fixed words cannot leak); a task filed without asking (what goes on
the Board is the builder's). Not detected yet: a restart that lost work, a slow start and a result too big to
read, which a session can still note.
