# A kind no longer chooses whether it fails at the review limit

- **Date:** 2026-12-05
- **Amends:** `decisions/2026-11-13-each-rigor-sets-its-review-rounds-and-fix.md` (the kind that fails at its limit)

## Decision

- `failsAtLimit` is removed from `KindDto`, `KindInput` and `KindPatch`. A blocker at the review limit fails every
  run (`decisions/2026-12-05-a-blocker-at-the-review-limit-stops-the-run.md`), so the setting has nothing to choose.
- The protocol is 18: removing a field is a protocol change. The `kinds.fails_at_limit` column stays, unread, so
  no migration is needed.
- The kind drawer loses its switch, the kinds list its "Fails at Limit" tag, and `list_kinds` the field.
- A review round that recorded structured findings shows each as Blocking or Not blocking; older rounds keep the
  severity words.

## Why

A switch that does nothing misleads the builder who turns it.
