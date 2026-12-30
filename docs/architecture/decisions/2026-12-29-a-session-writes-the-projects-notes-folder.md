# A session writes the project's notes folder

- **Date:** 2026-12-29

## Decision

A project may name one folder outside its repository for its plans and notes (Settings › General, Notes
Folder; empty by default). A chat's session without Full access creates and edits files there, by its edit
tools and by its commands, on Claude and on Codex. Every other folder outside its checkout stays refused, and
the refusal names the folders it may write.

- **Only the builder names it.** It is an app setting whose route takes the builder's word alone, not a key of
  `10db.json`.
- **It is checked when saved and as each session starts** (`projects/notes-folder.ts`), and fixed for that
  session. The folder must exist, and may not be or hold the home folder, lie in a folder with one of the closed
  names below, or overlap a project's folder, 10db's own files or files a session may never read. One that no
  longer passes opens nothing, and a refusal says why it can't be used.
- **An open session follows a change at its next message.** The check runs again before each message, and a
  session whose folder comes out different is closed and started again with the new one (`launchStale` in
  `chat/hooks.ts`), so a builder who names the folder after a refusal can go on in the same chat.
- **An edit there needs no place and no hold** (`chat/confinement.ts`). It must come from the chat's current
  session, and a turn that may write the checkout must still hold it.
- **The allow to make or change a file is settled**, so neither auto mode nor 10db's judge rules on it again. Git
  state and links out are refused there as in a checkout.
- **What git, an agent or an editor would run from it is closed** (`CLOSED_IN_NOTES` in `sandbox/file-access.ts`:
  `.git`, `.claude`, `.codex`, `.mcp.json`, `.vscode`, `.idea`). The edit tools are refused each at any depth, as
  written and by real path. Commands are refused those at the folder's top, whether or not they exist: a sandbox
  profile takes plain paths, so a deeper one stays open to a command.
- **A Codex patch that deletes or moves a note goes to 10db's judge**, as the same patch does in a checkout. When
  no judge can read it, it is refused, and the refusal points to `rm` or `mv` in a command, which the builder is
  asked about. Claude's edit tools can't delete or move a file.
- **It counts as ground a session writes** (`sandbox/lane-writable.ts`): none of the builder's MCP servers,
  skills or setup files load from any project's notes folder.

A lane, a reviewer and a second opinion get none of this.

## Why

A project can keep its plans outside the repository, as 10db does, and a session could follow that rule only
with Full access, which opens everything else too.

A session can edit `10db.json`, so a folder named there would let a session choose what its next one may
write. A setting only the builder changes can't be moved that way.

The where-to-work question and the hold protect the checkout from two writers. A note changes nothing in the
checkout, so asking would stop a session that is only planning.

Making and changing notes is what the folder is for, so those run with no judge. Git keeps no copy of a note, so
one that is deleted, or that another is moved onto, is gone: that is for the judge or the builder to allow.

What a session writes must not run later outside its sandbox. Three things could: a git hook, a server or skill
10db loads from the folder, and the hooks, servers and tasks Claude Code, Codex or an editor starts when the
builder opens it. In a checkout a commit or a review shows such a change; nothing shows one here, so the whole of
each is closed, `.codex` too, which a checkout leaves open. The cost is that a builder who keeps skills or
servers in the notes folder no longer gets them in sessions, and changes that configuration there by hand.

Turned down: a plain allow (auto mode or the judge may refuse a write outside the checkout, so the same edit
would pass on one account and fail on another), asking the builder about a patch's delete when no judge can read
it (the card for an edit names the file, not that the patch deletes it), reading the folder from a project's
`AGENTS.md` (prose a session can edit), and several folders (nothing needs a second one yet).
