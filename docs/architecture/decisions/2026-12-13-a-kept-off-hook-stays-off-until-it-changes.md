# A kept-off repo hook stays off until it changes, and keeping it off never approves it

- **Date:** 2026-12-13

## Decision

A project's hook card offers Keep Off Until Changed beside Allow All, Allow Selected and Not Now. It stores the
ticked hooks' hashes (`HookHash`: event, matcher and the hook's whole definition) as a refusal in the app setting
`trust.hook-refusals.<projectId>`, apart from the approvals. While a hash is kept off, that project's sandboxed
Claude sessions leave the hook out and raise no card for it; a changed definition has a new hash and asks again,
and another project has its own refusals.

- A refusal is never a yes. It approves nothing and records no acknowledgement of a hook the guard owns, and a
  refusal beats an approval: a hash both approved and kept off does not run, and no Allow answer approves a kept-off
  hash.
- Only the builder sends it, and only with picks that are each a runnable hook on the card as it is now. Anything
  else is refused and the card stays open, so a stale card or a foreign hash can't silence another command.
- This Project › Trust lists the kept-off hooks with Ask Again, which removes only that one refusal. It never
  approves, and it refuses while the hook is also approved, so the builder removes the approval first.
- It changes nothing for Full access, which loads the repository's settings itself and runs its hooks, as the card
  says, nor for Codex, which runs no Claude hooks.

## Why

Not Now brings the card back at every session, so a builder who never wants a repository's hook asked about it
over and over. A lasting no had to stay a no: storing it beside approvals, or as an approval with a flag, would let
one slip into the other, so refusals sit in their own setting and every reader treats them as stronger. Keying them
by the existing hash keeps "until it changes" exact without hashing script contents, which is a separate task. A
new table was turned down: the approvals already live in typed app settings, and this needs no migration.
