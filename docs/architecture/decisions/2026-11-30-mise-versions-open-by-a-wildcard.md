# A lane opens mise's versions by a wildcard over the version, never reaching `etc` or `lib`

- **Date:** 2026-11-30

## Decision

The lane, gate and MCP sandbox profiles grant toolchain installs by read pattern
(`apps/daemon/src/sandbox/read-patterns.ts`), not one entry per file:

- Under each installs root `R` (mise's `installs`, nvm's, volta's, pnpm's `nodejs` and `.tools` in a PATH
  entry), a version's top-level entries open by `R/*/*/[S]**`, where `S` holds the first character of every
  top-level entry of every real version, and by `R/*/*/<start>**` for a name whose first character an npmrc
  holder (`etc`, `lib`) shares, compared with case folded (`LICENSE` by `LIC`, `lefthook` by `le`). The
  version level is a wildcard, so a version installed after the profile is built opens the same way.
- No pattern can match `etc` or `lib`, in any case. `etc` never opens. `lib` opens as itself for each real
  version, a plain grant, so the deny of its builtin npmrc is re-emitted after it and wins.
- mise's `R/*/*` opens each version dir, alias link and backend record as itself, in place of one entry
  per alias and per backend record.
- A PATH entry's own files open by `<entry>/[S]*`, matched exactly, `S` leaving out the first character of
  every dir in it and of every closed name; the rest open as themselves.
- The profile drops a pattern whose base isn't allowed and refuses the session
  (`SandboxProfileError('toolchainPatterns')`) when a pattern reaches any denied path, by a case-folded
  match. `toolchainAccess` refuses one that reaches a toolchain secret.
- Codex takes no glob to allow, so its lane permissions grant each path a pattern matches when the session
  starts (`expandReadPattern`), the same paths it got before.

## Why

Claude Code prints the first 50 entries of `allowRead` and `denyRead` into every lane's start. On the
builder's Mac allowRead held 157 entries, about 97 of them mise's: every top-level entry of every version
but `etc`, plus each alias. A grant per version and pattern still comes to 51-55 entries there and grows
with every install, so the version level had to become a wildcard.

What that opens beyond the old profile, under Claude Code and srt only: a version installed mid-session has
its top-level entries readable when their names start with a character of `S` or one of the longer starts,
and its directory lists. Its `etc`, its `lib` and both npmrcs stay closed by construction: no pattern can
match them, and a profile with one that would is refused. A later `lib` opens at the next session, which
grants it by name. Codex already read later versions mid-session (it opens each listed dir whole).

srt's globs take only `*`, `**` and `[set]`, with no negation or braces, so "every name but `etc` and `lib`"
is written as a set of first characters plus a few longer starts. Seatbelt is treated as case-insensitive,
so the excluded starts are left out in both cases.

Turned down:

- Granting a whole version and denying its secrets: the npmrcs of every version would be in reach and
  `denyRead` would grow again by two per version.
- A pattern per version: still over 50 on the builder's Mac and growing with installs.

An alias link that leads outside the granted reads matches `R/*/*` too. On macOS a granted link opens only
the link, never what lies under its target, so nothing opens through it. srt's Linux path expands globs and
could bind the target there; 10db's lanes run on macOS only.

`apps/daemon/test/gate-toolchains.seatbelt.test.ts` holds it against the kernel: every toolchain still
runs, every npmrc (in another case too), age key and cargo credential stays closed, a later version opens
with its `etc` and `lib` closed, and both lists stay within 50, on a fake home and on the builder's own.
