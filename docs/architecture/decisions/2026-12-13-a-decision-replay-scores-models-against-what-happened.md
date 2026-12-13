# A decision replay scores models against what happened, on the Decisions account only

- **Date:** 2026-12-13

## Decision

Settings › Decisions can replay a decision's logged calls against OpenRouter's decision models ("Try on My
Decisions"), and Settings › Models plots each model's agreement against its cost or time per decision.

- **Four decisions are scored:** `shape_record`, `shape_elsewhere`, `question_route` and `thread_answer`. They are
  the ones 10db records something about afterwards. Every other decision says it has no score.
- **What counts as right:**
  - Shape's two: the shadow scoring's own truth (`shadowTruths`).
  - `question_route`: wrong when the builder rerouted the question; right when the route was acted on and the builder
    or a stakeholder then answered the card.
  - `thread_answer`: the option the builder or a stakeholder answered the card with, held against the newest reading
    of that conversation only.
- **No borrowed score.** A call with no known outcome is not sent. A rule's default, or an answer an agent gave
  unasked, is no outcome. When a route was overridden and there were three or more options, a model is scored only if
  it repeats the overridden one, which is wrong; the override doesn't say which of the others was right.
- **A replay reaches back as far as a call's input is kept**, 7 days
  (`decisions/2026-11-28-the-judge-call-log-keeps-each-calls-input-for-7-days.md`), and only to calls that stored the
  question as asked. The page names the number of days. The 7 days are measured at each read and before each send,
  not from the last prune, which runs only daily.
- **It runs on the Decisions account only.** When that account isn't OpenRouter, the page says why nothing can be
  replayed and no other OpenRouter account is used.
- **The builder picks the makers and sees the price first.** Before a run the page names what that decision's calls
  hold (Plan messages; a question and stakeholders' names; or a Slack conversation with its authors' names) and who
  it goes to. The estimate is each call's upper bound (a token per byte sent, at the listed price), a model with no
  listed price is not asked, and the run never spends past the estimate. Where the cap binds, some models are sent
  fewer calls, and their row says how many.
- `POST /judge/replay` is the builder's only: an agent can't start one.

## Why

Choosing a decision's model on list price and a generic benchmark says little about how it does on this builder's
work. 10db already holds the questions, and for these four it learns what happened.

- **Only the Decisions account:** a project's account is the builder's billing line, and 10db doesn't spend on one
  they didn't choose for this. Falling back to any other OpenRouter account was turned down by the builder. A builder
  whose decisions run on Anthropic, Bedrock or a plan login gets no replay yet, and the page says so.
- **7 days, not the log's 30:** keeping what a call sent for longer, to make a replay larger, trades a privacy limit
  for a sample size. Retention stays as it is.
- **Calls without outcomes are not sent:** they would cost money and put text in front of a maker for nothing.
- **Skip review** is not replayed: `review_size` is no longer asked, a task's rigor decides it
  (`decisions/2026-11-13-each-rigor-sets-its-review-rounds-and-fix.md`). The same holds for Shape's `shape_ready`.

What the score doesn't prove:

- It leans towards the model in use. "Right" often means nobody changed that model's answer, so a model that answers
  differently is marked wrong even where the builder would have accepted it.
- A Shape "no" is known only once a conversation is converted or has sat idle for 7 days, the same span inputs are
  kept, so in practice it comes from converted conversations.
