# Leaving the Report marks it read, and the Inbox row says where the news is, not how much

- **Date:** 2026-12-06
- **Superseded by:** `decisions/2026-12-22-what-the-builder-asked-to-be-told-is-an-update-in-the-inbox.md`

## Decision

- "Since you last looked" means since the builder last left the Report. Going back to the Inbox (Back to Inbox or
  Esc) or opening a decision's card from it posts `POST /report/read` with the `until` of the since-read window it
  last showed. The Mark Read button is gone. Leaving by the rail, or quitting, marks nothing.
- Before the first read the since-read window reaches back one day, not seven. The 24 Hours and 7 Days views are
  unchanged.
- The pinned row in Open shows decisions as a number, in yellow, and nothing else as a number: it names where the
  rest came from ("11 decisions and updates in 3 projects", "Updates in billing-service", "and nothing else new"). It is always drawn at
  a list row's height, with "Nothing new" when the window is empty and a placeholder while it loads.
- The Report's worth-knowing panels (each watchpoint, Assumptions, Skipped) show their first five lines and fold the
  rest behind "Show N more".
- `ReportDto.counts` keeps its meaning (decisions: open asks and setup health; worth knowing: listed hits,
  assumptions and skipped lines; routine: folded additive hits); the Report's tiles still show all three.

## Why

The row read "11 decisions · 278 worth knowing" on the builder's Inbox, and they called 278 overwhelming. The number
was large for two reasons. The window never reset: it starts at the last Mark Read, nobody had pressed it, so it held
the seven days before the first read, and the row's own name says "looked", which a builder reads as opening it.
And a count of lines grows with every lane: each assumption a lane made, each skipped listing and each unrecognised
watchpoint hit is a line, so a busy day of unattended work is dozens of them even after a reset. The number says
"backlog" while the Report is a digest; the row's job is to say whether anything waits on the builder (decisions,
which are actions) and whether there is news worth opening, which the projects it came from say in a few words.

Turned down:

- Keeping Mark Read and only capping the count ("99+"): the window would still never reset for a builder who reads
  and leaves, which is every builder.
- Marking read on opening: the Report's own since-read view would empty while the builder reads it, since the event
  stream reads it again.
- Marking read when the view unmounts: React's strict mode mounts twice in development, which would mark it read
  before the builder saw it, and a quit is not a look.
- Counting tasks instead of lines: closer, but still a number that grows with the factory's throughput, and skipped
  lines carry no task.

Opening the Report by accident and leaving marks it read; what it held stays in the 24 Hours and 7 Days views, and
open asks are decisions, which a read never clears.
