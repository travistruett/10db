# A lane opens mise's versions by a wildcard over the version, never reaching `etc` or `lib`

- **Date:** 2026-11-30
- **Builder's call:** approved on 2026-11-30, this narrower design over the task's proposed route (open
  mise's `installs` whole and deny `etc` and the npmrcs by glob). The rule "never open a dir whole and deny
  secrets inside it" stays.
- **Proven live** on the builder's Mac, plan login, at 013521fab: `test/lane-sandbox.live.test.ts` "keeps every
  mise version's etc and npmrc closed, one installed after the profile too, and runs every toolchain" and
  `test/codex.live.test.ts` "keeps a mise version installed after the profile was built from showing its etc
  and npmrcs, and node still runs" passed, and `measure:lane-context` printed allowRead 40, denyRead 37 and
  denyWrite 18.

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
- Each base whose versions open by pattern also yields secret patterns (`ToolchainAccess.secretPatterns`):
  `R/*/*/etc` and `R/*/*/lib/node_modules/npm/npmrc`, derived from the npmrc list, never written out. They
  never go into srt's settings, whose `denyRead` takes no glob and where the kernel already keeps them
  closed. They go to Claude Code's Read rules (`Read(//R/*/*/etc)` and its `/**`), the file-access judge
  (`FileAccessContext.secretPatterns`, matched with case folded) and Codex, as `deny` globs with each
  letter of the names a class of both cases (`R/*/*/[Ee][Tt][Cc]`).
- `buildLaneProfile` drops a `denyWrite` entry that lies strictly under another entry's real path, since srt
  denies a subpath. It keeps one when either is a link or doesn't resolve, when the covering entry is
  written through a link srt leaves unresolved (anything but macOS's `/private` twin), when a writable path
  lies at or under the covering entry, or when the covering entry lies inside a writable root, where Codex's
  narrowing of a deny inside a writable root could differ. Two spellings of one tree (`/tmp/claude`,
  `/private/tmp/claude`) both stay, for a consumer that keys paths as written.

## Why

Claude Code prints the first 50 entries of `allowRead` and `denyRead` into every lane's start. On the
builder's Mac allowRead held 157 entries, about 97 of them mise's: every top-level entry of every version
but `etc`, plus each alias. A grant per version and pattern still comes to 51-55 entries there and grows
with every install, so the version level had to become a wildcard.

What that opens beyond the old profile, under Claude Code and srt only: a version installed mid-session has
its top-level entries readable when their names start with a character of `S` or one of the longer starts,
and its directory lists. Its `etc`, its `lib` and both npmrcs stay closed by construction: no pattern can
match them, and a profile with one that would is refused. A later `lib` opens at the next session, which
grants it by name. Codex reads later versions mid-session (it opens each listed dir whole), so 10db sends
it the secret patterns to close their `etc` and npmrcs there (unproven, below); the file tools judge by
path and close them.

What Codex does with the deny globs is unproven. 10db sends them; the only sign that Codex 0.167.0 honours
one for a path made after the thread starts is a Seatbelt regex form (`(deny file-read* (regex …))`) in
the binary's strings, and on Linux and Windows it expands globs by a scan instead. Unconfirmed for 0.167:
whether it accepts a `[Ee]` class (if not, nothing matches, or `thread/start` refuses the config and every
Codex lane on a Mac with mise fails loudly), whether a glob that matches the `etc` dir also closes what lies
under it, and whether its `*` crosses `/` (then the deny also closes an `etc` deeper in a version, which no
toolchain command here needs). A lane can't nest Seatbelt to probe it. If the globs fail silently, a later
version's `etc` and npmrcs are readable in a Codex lane until the next session lists them, as before this
change. `apps/daemon/test/codex.live.test.ts` plants a version on the session's first call, after
`thread/start` built the permissions, so only the globs can refuse its npmrcs; it checks them refused, the
version's LICENSE read and node running. `apps/daemon/test/lane-sandbox.live.test.ts` does the same under
Claude Code, for every version on the builder's Mac, with `mise ls` and each tool's shim. Neither has run.

`denyWrite` holds one entry per other worktree and its git state; with each worktree's `.git` file and its
`<common>/worktrees/<name>` folded under the worktree and the common dir, it stays near one entry per live
worktree. A Mac with more than about 45 live worktrees would still pass 50, and so does a session whose
checkout is the main checkout of a repository with many worktrees: its common dir lies inside a writable
root, so each `<common>/worktrees/<name>` stays listed. That count is accepted over relying on Codex's
narrowing.

srt's globs take only `*`, `**` and `[set]`, with no negation or braces, so "every name but `etc` and `lib`"
is written as a set of first characters plus a few longer starts. Seatbelt is treated as case-insensitive,
so the excluded starts are left out in both cases.

Turned down:

- Granting a whole version and denying its secrets: the npmrcs of every version would be in reach and
  `denyRead` would grow again by two per version.
- A pattern per version: still over 50 on the builder's Mac and growing with installs.
- Opening `installs` whole and denying `installs/*/*/etc` and the npmrcs by glob in `denyRead`: it would
  end the rule above, and Claude Code silently drops the whole sandbox on a `denyRead` value it can't
  parse, so it needed proof outside a lane first. The read patterns get the same count with no glob deny.

An alias link that leads outside the granted reads matches `R/*/*` too. On macOS a granted link opens only
the link, never what lies under its target, so nothing opens through it. srt's Linux path expands globs and
could bind the target there; 10db's lanes run on macOS only.

`apps/daemon/test/gate-toolchains.seatbelt.test.ts` holds it against the kernel: every toolchain still
runs, every npmrc (in another case too), age key and cargo credential stays closed, a later version opens
with its `etc` and `lib` closed, and allowRead, denyRead and denyWrite stay within 50, on a fake home and
on the builder's own with every worktree of this repo as a checkout.
