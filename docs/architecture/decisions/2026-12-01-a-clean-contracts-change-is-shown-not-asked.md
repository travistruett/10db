# A clean Contracts change is shown, not asked

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-11-30-the-watchpoint-read-acts-only-once-it-agrees-with-the-builder.md` (the builder's ruling to keep Contracts at Ask)

## Decision

The Contracts and API starter is Show. A clean hit is an Activity line and a fold on the task, with no Look card.
A reviewer ⚠ on a Contracts file still raises a card. Migrations stays at Ask.

An unedited Contracts copy moves to Show by starter revision 4, once. An edited copy, a project override and every
other watchpoint are left alone, and a list saved at revision 4 is never moved again, so a builder who sets
Contracts back to Ask keeps Ask. A builder who had deliberately kept the unedited starter at Ask is
indistinguishable from one who never touched it and moves too; they can set it back in Settings.

## Why

Of 11 Look cards raised after 21:00Z on 2026-11-30, 10 were answered by an agent. Agent answers are left out of the
score that lets the judge's read act, so the cards never stopped. The builder: "Often I feel like this isn't even
relevant to me". A clean change to a contract is rarely worth the builder's attention, and a warning from the
reviewer still reaches them. Ruled 2026-12-01 by 10db-da with the builder's go-ahead.
