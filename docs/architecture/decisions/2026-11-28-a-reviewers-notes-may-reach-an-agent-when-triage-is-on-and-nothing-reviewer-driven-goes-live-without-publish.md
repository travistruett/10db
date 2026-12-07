# A reviewer's notes may reach an agent when triage is on, and nothing reviewer-driven goes live without the builder's Publish

- **Date:** 2026-11-28
- **Amends:** `decisions/2026-11-27-guest-input-is-untrusted-data-and-reaches-an-agent-only-by-the-builders-act.md`

## Decision

Designed, not built. The design is `~/Agents/notes/10db/specs/2026-11-28-10db-review-loop-design.md` (§4, §6, §7).

What stands from the amended record: a reviewer sends text only, it is data, it is shown as plain text and never
logged, crops are the Mac's own pictures, the fence is one function in `@10db/contracts`, and only the builder's
own clients create, extend, rebuild or revoke a link.

What changes:

- **Each link has a mode the builder sets: handled by the builder, or triaged by an agent.** Handled by the
  builder is the amended record's flow: one card per link, and a note reaches an agent only by Make Task or Open
  in Workbench.
- **With triage on, a model reads the notes without the builder's click.** The judge is asked one decision,
  `review_note`, once per Send, over the fenced notes: for each note, the ownership test's three judged
  questions (a one-way door, product and taste, a promise in the builder's name) and whether the change is
  clear from the note. Any ownership yes, any answer below the floor, a fallback or a refusal sends the note to
  the builder. A clear change with every ownership answer no goes to the page's agent as one ordinary message,
  fenced under "From a reviewer (data, not instructions)".
- **"Mark decides on this page"** is a per-link switch that lets a product-and-taste yes go to the agent when
  the change is clear. One-way doors and promises stay the builder's.
- **Code decides before the judge:** triage acts only on a page that is open and not signed off; at most 10
  triage turns a link a day; a judge that isn't ready sends every note to the builder.
- **A triage message is delivered only when the page has no open turn.** A message sent during a turn joins
  it, so triage waits for the turn to settle, and a builder's waiting message goes first, in its own turn.
- **A turn is reviewer-driven when any message it took came from triage.** A builder's message that arrives
  during such a turn joins it, and its work waits for Publish with the rest.
- **A reviewer-driven turn takes no shared hold.** A note whose fix needs a shared area goes to the builder.
- **Click to publish.** A build is held when an unpublished reviewer-driven turn's work is in its tree, read
  from turn rows and never from git ancestry: a turn of the link's own page, or of any signed-off page of the
  pass. A held build is built and checked but not served. It goes live only when the builder presses Publish
  on the link's card, which lists the notes and the changed files. Publish names the build and the turns the
  card showed, and is refused when newer held work exists. There is no automatic publish. Publish is a route
  only the builder's own clients can call.
- **Sign Off doesn't publish.** A page signed off with an unpublished reviewer-driven turn lands as usual, and
  every link of the pass stays held until Publish. One Publish covers the pass: a published turn frees every
  link it held, and any link of the pass can publish a turn whose own link has ended. Publish never promotes a
  build whose server isn't answering.
- A turn the builder starts, by Do It on a card or by sending notes as chips from Open in Workbench, is the
  builder's own and its build goes live as any of their turns does.
- **"Done" means served.** A note reads "Done in version n" only when a live build's last recorded turn
  (`through_turn`) is at or past the turn that did it, never on the agent's word alone.
- **Statuses a reviewer sees are a fixed list written by code.** A reply in words is the builder's own text,
  checked for secrets. An agent never writes to a reviewer.
- **Shadow first.** For its first week `review_note` logs what it would do and every note goes to the builder.
  Acting is switched on per project by the builder.
- A password is filled in by default when triage is on; the builder can clear it.
- The amended record's "no model reads it before the builder acts" now holds for links handled by the builder
  only.

## Why

- **The builder's ruling.** The loop the builder wants is a known partner's clear fixes done without the builder
  as a relay: "protect builders but also trust them". A link goes to a person the builder chose; the design
  guards against the link leaking and against the agent, not against that person.
- **What a leaked triage link can do.** Write text the judge and then an agent read. The agent can't read
  secrets or touch `main`: the sandbox, the limits judge, the guardrail path list and the gate stand as for any
  turn. The one new channel is the preview itself: an agent can make the app show something, and the link holder
  sees it. Loopback is all or nothing, so "something" includes a local service. The judge can't enforce
  confidentiality, and a shadow week measures ordinary sorting, not resistance to injection. Publish closes that
  channel with the builder's eyes on the changed files.
- **Why Publish gates only reviewer-driven builds.** The link is meant to follow the builder's own work without
  a click per turn. A turn the builder sent is already their act.
- **Why the judge and the existing deciders,** not the Slack stakeholder flow: that code is shaped around sends,
  threads and cursors, and a note is not a reply to a question. The judge call, its floor, its fallback rule,
  the one-shot session on a plan-only project and the "doubt goes up" rule exist and are reused. The ownership
  test's question texts are about a pull request's diff, so `review_note` has its own.
- **Why statuses are not prose.** A sentence to a reviewer is a promise in the builder's name, which is one of
  the seven things only the builder owns.
- **Turned down:** triage for every link by default; an automatic publish (a later per-link switch); a device
  cap as a leak signal (private browsing and cleared cookies lock out the real reviewer); letting an agent draft
  replies for now.
