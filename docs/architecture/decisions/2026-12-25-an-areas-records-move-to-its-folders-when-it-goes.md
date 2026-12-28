# An area's records move to its folders when it goes

- **Date:** 2026-12-25

## Decision

A save of a project's settings that removes or renames an area moves that area's current and proposed records to the
project, naming the area's folders as their parts, in the same write; where the folders can't be named, the record is
the whole project's. A moved principle whose key the project already uses gets a free one (`ui.tables-2`), so neither it
nor a proposal accepted later replaces a rule it had nothing to do with. A record left under an area the project no longer has is **lost**: no session gets it. That is
worked out on read and never stored.

Lost records move only when the builder saves the move. Knowledge says how many there are, and Choose Places lists each
with a folder suggested by the same question Suggest Tags asks, on every kind of account. Where the account can't
answer, the list still opens, says why, and each place is chosen by hand.

A principle an agent proposes can name folders, and keeps them when it is accepted.

## Why

A record's area is stored as a name, so removing or renaming an area left its records where no session looked, with
nothing to say so. Folders keep saying where a record applies whatever the areas are called.

Turned down:

- **Moving lost records without asking.** A folder chosen by a model can be wrong, and a rule in the wrong folder is
  as quiet as a lost one.
- **Refusing areas on new records** (the form, `record_decision`, proposals, the Inbox card, Convert, the command
  line). With an area's records moving when it goes, a new area record can't be lost, so the ban buys nothing now.
