# Routes and fields no window uses are removed, so the protocol is bumped to 26

- **Date:** 2026-12-25
- **Amends:** `decisions/2026-12-01-the-builder-can-delegate-card-kinds-to-a-coordinating-agent.md`, for its card
  kinds: `acceptance` and `read_permission` are left, `try_it` is gone

## Decision

`PROTOCOL_VERSION` goes from 25 to 26. These go, each with its row in the table of actions:

- **Playbook:** `GET` and `DELETE /playbook/move-report`, the note about settings a move left behind.
- **Evals:** `GET /projects/:projectId/eval-suggest`, which always answered that suggestions were available.
- **Updates:** `POST /settings/self-update/dismiss-updated`, and `updatedTo` on `SelfUpdateStatusDto`.
- **Review links:** `POST /review-links/:id/notes/sent`. Sending the notes to a task still closes them.
- **Try It cards:** `tryIt` on `AcceptanceDetail`, and `try_it` as a card kind an agent may answer.
- **Accounts:** `signIn` on `AccountCreatedDto`, the command for signing in by hand. An account is signed in with
  `POST /accounts/:accountId/connect`.
- **Benchmarks:** `name`, `creator`, `releaseDate` and `pricing` on `AaModelDto`.
- **Plan record:** the `document` filter of `GET /shapes/:shapeId/record/:list`.

The settings `playbook.moveReport` and `self_update.updated_to` stay in the database, unread.

## Why

An audit read every caller and found none, or found only answers that never change.

A stored card or benchmark that still carries a removed field is read without it. A stored delegation keeps its other
kinds; one of `try_it` alone reads as off. An open Try It card is an ordinary acceptance card now, and closes a day
after its batch ships.

The daemon no longer needs a name and a maker on every benchmark entry, so an entry missing one no longer fails the
whole sync.

`packages/contracts/AGENTS.md` makes removing a field or a route a protocol change: a window built against 25 requires
some of these, so the handshake asks for the matching build instead.
