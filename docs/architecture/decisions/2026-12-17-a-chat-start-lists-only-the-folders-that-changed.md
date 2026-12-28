# A chat's start lists only the folders that changed

- **Date:** 2026-12-17
- **Amended by:** `decisions/2026-12-24-a-full-folder-memory-keeps-what-it-has.md`, how many folders are remembered and what a full memory does
- **Amends:** `decisions/2026-12-08-an-attended-chat-reads-like-claude-code.md` (how its start walk reads the
  projects; what the walk looks for and denies is unchanged)

## Decision

The daemon keeps one memory of folder listings (`sandbox/directory-listings.ts`), shared by every session's walk
for secret files. Each walk still visits every folder, but reads its timestamps first and lists it again only if
they, or the folder itself, changed.

- A listing is kept only if the folder had been still for 2 seconds when it was listed. A failure is never kept.
- Links are resolved on every walk, since a link's target can change without its folder changing.
- The bundled daemon walks every project in the background at launch, and a new one when it is added.
- `node_modules` and `.git` stay the only folders skipped. `.venv`, `dist` and `target` are searched.
- The memory is not saved to disk. The gate's, lane commits' and Codex's no-sandbox walks don't use it.

## Why

A walk of every project held a chat's first turn for seconds, nearly all of it listing folders that had not
changed since the last chat.

- **Timestamps, not file events.** Adding, removing or renaming an entry always moves its folder's timestamps, and
  the check happens at the moment the answer is needed. File events can stall or arrive late, and 10db's watcher
  doesn't cover idle projects; a missed event would leave a new `.env` readable.
- **Build folders stay searched.** A build can copy a real `.env` into its output, and `projects` scope has no name
  glob to close it.
- **The 2 seconds** cover file systems whose clock is coarse: a file made in the same tick as a listing leaves the
  timestamps as they were, so the listing would look current without it.
- Cost if wrong: a network or external disk that reports timestamps late hides a new `.env` from the walk for that
  long. In `machine` scope the name globs still close it to commands. A chat opened before the launch walk ends
  waits for the folders not yet listed.
