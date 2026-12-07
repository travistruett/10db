# A lane merges its base through 10db

- **Date:** 2026-12-07

## Decision

A lane calls `merge_base { opId }` to bring its base, as it is now, into its own copy mid-session. It is built
(`delivery/lane-base-merge.ts`), and the lane's brief names it for work that landed on the base after its copy
was cut.

- It is the base merge a gate makes (`BaseUpdates.beforeGate` with `inSession`), run in the batch's turn among
  its gates. The call answers `merged`, `up_to_date`, `conflicted` or `not_merged`, with the files and an
  instruction.
- A conflict 10db can mark is committed with git's markers and handed to the lane to resolve, as a gate's base
  merge is. One it can't mark leaves the copy as it was, and the lane carries on without the base.
- It raises no card about the base (`BeforeGateOptions.forLane`); a later gate raises what still stands. The
  batch notices a base merge posts stay, and so does the card for a network host an install asks for, as
  `install_dependencies` raises it.
- Nothing is merged while the copy has uncommitted changes, into the builder's checkout, into a Workbench
  pass's copy, or for a read-only step.
- After a first `merged` answer it merges once more, because a merge that only closes an earlier conflict's
  resolution leaves the base's newer commits out.

It behaves the same on a Claude plan, Bedrock or an API key, and a Codex plan: it is a 10db tool and a line of
the brief.

## Why

A lane's sandbox can't merge. A Fix CI lane told that its cause was fixed on the base asked the builder to
merge it and was held until they answered, though 10db already merges the base at gates and at launch. Asking
to merge a lane's own base into its own copy touches no hard limit: it destroys nothing and sends nothing out.

Turned down:

- Letting the lane run `git merge`: its git dir is read-only, and 10db coordinates the writers of a copy.
- Merging over uncommitted changes: the install and the generators would read half-made edits, and
  regeneration refuses a dirty tree.
