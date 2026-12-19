# A project's Linear key is its whole Linear connection

- **Date:** 2026-12-19
- **Amends:** [A project can read linked issues directly from Linear](2026-12-16-linear-can-read-linked-issues-directly.md), where it says matching, the start check, the daily check and all updates keep their existing paths
- **Amended by:** [Linear issues are imported from a list, in their own words](2026-12-19-linear-issues-are-imported-from-a-list-in-their-own-words.md), for importing from a list using the key; only the chat still uses the account's sign-in

## Decision

While a project has a saved Linear key, that key is the project's whole Linear connection for the reporter:
updates (comments, status moves and picture uploads), issue matching, Auto-start's check, the daily check and
the read of linked issues. With no key, everything runs through the agent account's own Linear sign-in as
before, and disconnecting the key goes back to it.

- **One server.** A reporter session of a keyed project has one Linear server: Linear's hosted MCP server, with
  the key as a bearer token. It has none of the account's own Linear servers and no claude.ai connector. 10db's
  own comment and upload writes go through that entry, as they do for any Linear entry that carries an
  Authorization header, and the agent's reads and guarded `save_issue` use it too. The reporter's guard is
  unchanged. The key is sent only to Linear's own host.
- **No fallback.** A key that is saved but unusable (gone from the Keychain, now another workspace or viewer, or
  refused by Linear) never hands the project to the account's sign-in. Its updates hold with a reason that names
  the key and says to replace it under Settings › This Project › Linear. The hold is the project's: the account
  is not taken as signed out for other projects, and a finding about the account's sign-in does not hold a keyed
  project. No stand-in account is chosen for it. Replacing, selecting or disconnecting the key wakes the
  project's held updates.
- **One place asks.** Whether a project reaches Linear is `LinearSignInReads.list(projectId)`. For a keyed
  project its own account reads as reaching Linear, flagged `keyed`.
- **Switches and changes.** Turning Linear off for the project or Your MCP servers off in Trust still stops
  every use of the key. A key replaced or disconnected while a run is starting is never used: the session is
  not started, and a session already running makes no further call and writes no further comment.
- **From Linear is the exception.** Importing opens a Plan session with many tools, so it is never handed the
  key. Its check reads the account's own sign-in, and with a key but no sign-in it says plainly that importing
  needs the account signed in to Linear while the key covers linked issues and updates.
- **Provider parity.** Claude and Codex sessions take the entry the way they take any of the builder's remote
  servers: Claude over its control channel (`setMcpServers`), Codex in the thread config over stdin, never a
  command line. The key is in no log line, event, transcript or stored row.
- **What the key needs.** Linear's documentation says `fileUpload` needs "Create and update issues" or "Create
  comments", not Write. The least a key needs is Read, Create and update issues, and Create comments. Write also
  covers those, so the page asks for Read and Write, two boxes to tick; Admin is never needed.

## Why

The key and the sign-in were two halves of one connection: the key read linked issues, while comments,
pictures and status moves still needed the account's sign-in. A builder who saved a key with Read and Write
reasonably expected it to do everything, and a project could hold a key that worked while its updates held for
a sign-in it had not been asked for. Making the key the whole connection removes the split and the wrong
instruction. Falling back to the account's sign-in when the key fails was turned down: it would write to Linear
as a different identity than the one the builder chose, silently. Handing the key to the Plan session was
turned down because that session has many tools and the key's reach is wide; importing keeps asking for the
account's own sign-in.
