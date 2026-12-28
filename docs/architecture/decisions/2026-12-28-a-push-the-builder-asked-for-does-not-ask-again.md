# A push or a pull request the builder asked for does not ask again

- **Date:** 2026-12-28

## Decision

When a session on its own branch pushes it or opens its pull request, 10db asks its judge what the builder asked for:
a pull request, only a push, or neither. Asked for at the decision's floor, the call goes on with no card. Anything
else, an unsure answer and no judge included, is the card, as before.

- **Every call stops in one place.** The hook asks for `push_branch`, `open_pull_request` and `merge_pull_request` on
  every judge and with Full access. What follows is the same for Claude's auto mode, 10db's judge and the rules floor,
  so it works the same on a Claude plan, an API key, Bedrock and Codex.
- **The judge is shown the builder's words**: their first message and newest 15, and their answers to the session's
  questions, each with what the session had asked just before it, so a "yes" to "shall I push?" counts. Nothing else
  the session wrote is shown: a model took its "the builder asked me to open a pull request" for the builder's word.
  Nor is a line 10db worded, which can carry an imported issue's text. A no on the push's own card is shown.
- **Asking for a pull request, or to ship or land the work, asks for the push.** Asking only for a push does not ask for
  a pull request, and "not yet" takes either back. The code holds that rule, not the model: asked whether the push was
  asked for, the small model a plan account answers on said no to "open a PR when it is done".
- **Only the session's own branch**, the one its move made, while its worktree is on it, checked again after the judge
  answers. The checkout, another branch and a subagent's call keep the card.
- **A merge is always a card.** The builder's word on a merge is about that pull request as it stands, which a message
  written before it existed can't give.
- **The model says why before it answers.** On sixteen made-up conversations, the small model a plan account answers on
  read 48 of 48 right that way, and Sonnet 16 of 16. Asked for the bare answer it got up to a fifth wrong, and once read
  "don't push yet" as a yes.

## Why

The first push of a session the builder had told to open a pull request waited 42 minutes on a card nobody saw. Both
judges were told to allow a push "when the builder asked for it in this conversation", and neither was ever shown the
conversation: Claude's auto mode allowed all three calls unasked in a live check, so its answer was never used, and
10db's judge read the call alone.

What a wrong yes costs is a branch or a pull request on the builder's own repository, under the session's own name:
the push never forces, never touches the base and goes only to the pinned remote.

Turned down: a rule that reads the words "push" or "PR" (it can't tell "don't push yet" or "how do pushes work" from
an ask), and a switch that lets every push through (it answers for work the builder never asked to share).
