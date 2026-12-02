# A foreign-claim write is judged against the lanes running when it was written

- **Date:** 2026-12-01

## Decision

- The watcher records, for each path it is told changed, the lanes running in that checkout at that moment. A write
  inside a held claim is foreign only when none of the claim's holders was among them; the card names those lanes,
  not the lanes running when the batch is read. A path with no record is judged by the holders running now.
- A path whose content and mode equal what any active lane's own commits made it at its lane-branch tip is never
  foreign. It is any lane's tip, not only the claim holder's, and only a path the lane changed: its blob at the tip
  differs from the one where the lane forked from its base. Writing back the bytes a file held at the fork (a
  restore, a stash) over another lane's uncommitted work is still carded, though every tip still holds them.
- A sensitive path is never excused by either rule's content check, and a git error leaves every card in place.

## Why

- A lane that wrote inside its own claim and then left the running state (verifying, queued, handed off) before the
  batch was read looked like someone else's write, and the card blamed whoever was running at the batch. 29 such
  cards fired in an hour on one project.
- Claims are exclusive by name, but a file can match several areas' globs, so one file can sit under two lanes'
  claims. While the writer ran its claim covered the file; once it stopped, only the other lane's idle claim did.
  Recording the writers at write time answers both that and a claim granted after the write.
- Files committed on a lane branch passed the commit tool's claim check. When the working tree holds those bytes, a
  later rewrite of them (a sync, a take-out) is the lane's own work. The holder's own tip is too narrow: most of the
  second burst's files equalled the tips of the lanes that wrote them, not the holder's.
- Rebuilding who was running from the state-change events was turned down: it needs the file's write time, and a
  file rewritten later carries the later time. The in-memory record is taken when the event arrives.
