# A repeat lane question is answered from the builder's decision

- **Date:** 2026-12-07

## Decision

With a project's **Answer From Records** setting on (off by default), `ask_human` from an unattended lane is
answered at once when the builder already answered the same question. 10db's own question cards are never
answered this way.

- **The same question** has the same category, topic, title and set of option labels (the park choice aside),
  ignoring case, spacing and end punctuation. Nothing is matched by similarity.
- **The newest decision decides.** Of the decisions in scope (the builder's own, the project's, and those of the
  task's areas) made from a card with that key, only the newest counts, whatever its state. It answers only if it
  is current, was answered in the Inbox rather than in Slack, by the builder or an agent on their behalf, filed no
  prerequisite, and chose one of the options now offered. Otherwise the question is asked; an older decision is
  never fallen back on. Withdrawing or superseding a decision therefore stops it, and a decision written by hand
  or with `record_decision` never answers.
- **Asked every time:** a one-way door, a question naming a prerequisite, a category that records no decision, a
  task of a security, auth, migration or dependency kind, and a title, topic, consequence, scope or option that
  matches the word list in `apps/daemon/src/inbox/answered-from-record.ts` (security, sign-in, sessions and keys;
  stored data, records and deletion; packages, libraries and other outside code). The list errs toward asking but
  can't catch every phrasing, such as a library named only by its name, so the setting's help says it skips what
  the words point to rather than promising it never answers such a question.
- **What is written:** a question card already resolved, decided by a rule, naming the decision; a line in the
  task's thread; no new decision and no notification. Factory counts these apart from the builder's cards.
- **Overruling** is Withdraw This Answer on the resolved card. It stops later answers and redoes nothing.

The rule runs in the daemon, so it is the same on a Claude plan, Bedrock or an API key, and Codex.

## Why

A wrong repeat is worse than a card, so the key is exact and every doubt asks. Matches will be few, since agents
seldom word a question the same way twice; full-text or similarity matching was turned down because it can
answer a different question. Falling back to an older decision was turned down: a withdrawn newest answer says
the builder changed their mind.

Permission cards are left out. A project-wide allow already stores a rule, unattended lanes skip a refused call
rather than raise a card, and Deny and Allow once record no decision to answer from.
