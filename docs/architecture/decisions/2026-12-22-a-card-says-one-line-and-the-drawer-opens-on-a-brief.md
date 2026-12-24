# A card says one line, and the drawer opens on a brief

- **Date:** 2026-12-22
- **Amended by:** `decisions/2026-12-22-a-task-is-asked-about-at-the-foot-of-its-drawer.md`, a third tab and a box at the foot

## Decision

- **A card is a name and at most one line.** The name is the task's short title, two to six words a model gives a
  task whose own title is long; without one the card shows the title. The line is the one thing the builder would
  act on or wait for, in a few words, from one rule table (`card-line.ts`). A card whose column already says it
  has no line. Everything else a card used to carry is in the drawer and in the card's spoken summary.
- **Blocked reads "Needs you" and leads the state columns.** It holds only what waits on the builder. A run that
  goes on by itself (a usage limit, a red base branch, someone asked in Slack, a failure 10db is working on)
  shows in In progress and says what it waits for. The daemon's status is unchanged; the Board places the card.
- **Columns of the builder's own start folded.** They hold parked work and are the longest. A folded column shows its
  name and count, takes a dropped card, and opens for a search that finds something in it. What the builder opens
  stays open, in that browser.
- **The drawer opens on a brief.** Its head is pinned: the column, the title, the links out, one menu and two tabs.
  Brief says where the task stands, what that means for the builder and the one thing to do; then what the task
  promises; then one closed line for each thing there is to look into. Activity is what happened.
- **Nothing is inserted above the tabs.** What was a banner is a line of Activity, or the headline itself when it
  is what the builder has to deal with.
- **A question is answered in the drawer,** with the Inbox's own card, in place of the headline.
- **Short titles are asked of the project's own account,** in batches, in the background, so they work on every
  account kind. A failure is logged and left: the card falls back to the title. They are off with the judge.

## Why

On a real board of a few hundred tasks a card held up to a dozen facts, three of them sentences, and the drawer
opened on stacked alerts that pushed its tabs off the first screen. The same state was written up to four times
in different words, and the builder had to read all of it to learn whether a card wanted anything from them. Half
the cards under Blocked wanted nothing: they were paused and would go on alone.

Turned down:

- **Cutting long titles to one line.** They share their first words ("Make the invoice export…"), so what tells
  them apart is what gets cut.
- **Asking agents to write short titles when they file a task.** Tasks also come from the builder, Linear and
  older boards, and a rule in a prompt is followed sometimes.
- **A new status for "going on by itself" in the daemon.** The scheduler, the Inbox and the chat tools read
  Blocked as "not moving", which is still true of these runs. Only where the card is drawn differs.
- **A wider drawer.** The width was not what made it hard to read, and a wider one hides the Board beside it.
- **Keeping an Overview tab with sections.** A section takes its full height whether or not it is wanted. A closed
  line costs one row and its body reads nothing until it is opened.
