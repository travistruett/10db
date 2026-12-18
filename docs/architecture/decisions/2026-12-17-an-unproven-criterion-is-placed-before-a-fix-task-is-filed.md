# An unproven criterion is placed before a fix task is filed

- **Date:** 2026-12-17
- **Amends:** `decisions/2026-12-01-acceptance-and-try-it-cards-stop.md` (the bullet "A criterion still unproven when the change lands is filed as a fix task")

## Decision

The landed sweep places each unproven criterion in one class before it files anything:

- **Code:** a change to this repository's files, made and checked in a sandbox with no sign-in, paid call or other
  machine, can make it true. Only these are filed as an "Attempt n of 3" fix task, and the task carries only these.
- **Builder:** only the builder can prove it (by hand, Chromium or WebKit, this Mac under load, a live or paid run,
  a sign-in, a published release). It becomes a QA checklist step.
- **Outside:** its proof lives outside the checkout (a spec, plan or note, a path beyond the repository). It becomes
  a QA checklist step carrying the text the lane drafted (`Checklist: <criterion> :: <how>`), or a plain line when
  none was drafted.
- **Void:** it states a process (running checks, lint or a review, which 10db runs itself) or names code that no
  longer exists. It is marked void with one Activity notice and asks nothing.

The closed tables place first (`criterion-class.ts`, `hands.ts`); the judge's one extra question per criterion
(whether a change to this repository's files can make it true) places the rest, and a criterion with no answer
stays Code. None of Builder, Outside or Void raises a card or a task. A fix task whose run changed nothing ends its
chain: no further round, and what is left goes to the checklist. A new task, an agent's edit
(the 10db-task CLI, `edit_task`), a follow-up and a proposed plan refuse a criterion that only names a process, and
say why. The store and the API's edit route take one, since older tasks hold them: an Undo, the task drawer and
Run These Now send or copy stored criteria.

## Why

Every "Attempt 2 of 3" follow-up of one week was for a criterion no change could make true: a browser check, a load
measurement, a spec outside the checkout, a process statement. Each cost a full lane and ended unproven. The
builder's checklist is where those belong. A wrongly placed code criterion is the risk: the tables are narrow, the
judge question asks whether a change can make it true, not whether the diff did, and no answer keeps today's
behaviour (Code).
