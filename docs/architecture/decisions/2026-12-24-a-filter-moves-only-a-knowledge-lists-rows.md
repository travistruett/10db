# A filter moves only a Knowledge list's rows

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-11-08-knowledge-is-two-tabs-with-shelves.md`, the State column and its sort;
  `decisions/2026-12-24-a-record-says-where-and-for-what-work-it-applies.md`, where the tree sits

## Decision

- Choosing a shelf, a place or a search changes a list's rows and nothing around them. No line appears above the
  table, no column comes or goes, and the filter's popover stays open where it is.
- The first column's title says the shelf: Principle, Past Principle, Proposed Principle.
- A past record's state is a line under its words. The State column and its sort are gone from the view; the list
  route still sorts by state.
- Pending draws the principles list's columns under the same stored layout, with Accept and Reject under the
  proposal's words.
- The banner about waiting proposals stands on every principle shelf, not only on the others.
- The tree and the list are two panes of one card. Under 900 px of content the list has the card to itself, and its
  first column's filter offers the same places as a tree select.
- The records that name no part are Whole Project, and the row is left out while no record names a part.

## Why

The builder called the change of layout on Pending and Past awful: a line of text pushed the table down, State took
its width from the first column and carried the filter's button away from the pointer, and Pending was another table
whose arrival closed the filter. The tree stood bare beside a raised table and looked adrift, and under a medium
window it was not drawn, so a part could not be chosen at all. Everything and Applies Everywhere held the same
records on every project, since none had a tagged record.

Turned down:

- **The shelves as a switch above the table.** It would say the shelf without a popover, but the lists' filters live
  in their headers, and a second row of controls costs height on every visit.
- **A State column on every shelf.** It would read Current on each row of the shelf shown most.
- **The tree in a drawer when narrow.** It covers the list it narrows; the filter is already where a list is
  narrowed.
