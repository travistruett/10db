# agent-os's words reach Knowledge only when the builder takes them

- **Date:** 2026-12-14
- **Superseded by:** `decisions/2026-12-24-10db-reads-nothing-from-agent-os.md`

## Decision

10db reads `principles.md` from the agent-os folder and never writes to agent-os. The folder is named in
Settings; until then it is `TENDB_AGENT_OS_FOLDER`, or `~/Projects/agent-os`. It is read every minute, and
again when a principle record is saved. Each principle is compared, by topic key, with the current All
Projects record of that key.

- **One Inbox card lists every difference**, with Supersede on a row whose record says something else and Add
  on a row with no record. It is rewritten as rows change and closes when nothing differs.
- **A dismissed card stays away** until a difference it has not listed appears.
- **Supersede replaces the record's words; Add files a policy** at scope All Projects. Both are refused when
  agent-os no longer says what the card showed. The agent skill token can do neither, nor read or change the
  folder.
- **A principle's words are its bold opening sentence and what follows**, up to `*Mechanism:*` or
  `*Knowledge:*`, on one line and without bold marks.
- **Words that may be partial never reach a record.** One numbered bold paragraph without exactly one
  `*Knowledge:*` key at its end makes the whole file unreadable. An unreadable or missing file raises
  nothing, closes an open card, and shows its state in Settings.

No model is called, so it behaves the same on every account kind.

## Why

A principle is the builder's to word, so a difference is shown and never applied on its own: a record may be
ahead of the file, or differ on purpose. One card rather than one per principle keeps a first comparison from
filling the Inbox. The card can be dismissed because a deliberate difference would otherwise stay there for
good. Rows are answered through their own route, because an answer to the card's options closes the whole
card. Skipping only the malformed entry was turned down: a paragraph wrapped or cut in an unexpected way
would offer a fragment as the builder's principle.
