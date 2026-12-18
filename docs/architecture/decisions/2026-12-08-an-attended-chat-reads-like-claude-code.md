# An attended chat reads like Claude Code: the Mac but secrets

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-11-30-a-session-asks-to-read-a-folder-through-request-read.md` (on the open base,
  `request_read` answers "already readable" except in a closed region) and
  `decisions/2026-11-30-mise-versions-open-by-a-wildcard.md` (an open profile carries proven glob denies)
- **Supersedes:** the Shape spec's section 5.2 line on a chat's reads

## Decision

A sandboxed attended chat (`ShapePrepareInput.chat`, never a Full access relay) runs its commands on an open
read base, built by `buildLaneProfile` from `input.openReads` (`sandbox/open-reads.ts`). Every other session keeps
the deny-all base, byte for byte.

- **`machine` scope** (a harness whose sandbox takes the name glob: `HARNESS_TRAITS[h].takesNameDenyGlob`, Claude
  Code's and Codex's): `denyRead` has no `/`. It holds `ENV_NAME_DENIES` (`/**/.env*`, `/**/.dev.vars*`), every secret file the
  start walk found in each registered project and in the session's checkout (and each link's real target), the
  credential stores (`credentialStores`), the closed regions (`~/Library`, `/Volumes`), the protected reads, the
  sandbox roots, every toolchain secret and the toolchain's secret patterns as globs. `allowRead` keeps only what
  lies strictly inside a deny (setup reads, plan files, the temp dir, a stored Read rule's folder in a closed
  region) and this checkout's `.env.example`-style templates as single files, so no plain allow ever sits over a
  sibling's `.env`.
- **`projects` scope** (a harness that can't take the glob): `/` stays denied and each registered project's
  `repoPath` opens, with its secret files denied by path.
- Every denied path is denied under its real spelling too, and the credential stores and closed regions whether or
  not they exist yet.
- `projects` scope denies only the secret files found at start: a `.env*` made in a sibling mid-session is readable
  until the next session, and the chat's note says so.
- A grant kept in either scope (a read list entry, a plan folder, a toolchain read inside a deny) is walked for
  `.env*` and `.dev.vars*` names, which are denied by path whatever the glob does.
- **Closed twin.** `LaneSandboxSpec.closedSettings` is today's profile for the same session. A walk that can't
  list a project folder, a link whose target holds something a session needs, or an open profile that can't be
  built put the session on it from the start, with one note naming the cause.
- **Start check.** Claude Code is asked for its loaded settings before the first prompt (`openReadsProblem`:
  sandbox on, every ask rule, and each `ENV_NAME_DENIES` string as written in the effective `denyRead`). If it
  isn't, the session closes and starts again on the closed twin (one more start, the same resume id, nothing sent),
  and the first message says the commands read only the project. A second problem refuses the session as a lane's.
- **Claude Code's file tools** keep the credential stores, secret files and closed regions in their `Read` deny
  rules. No name-glob rule is added: it would close `.env.example` to the Read tool.
- **The release check** (`agent-cli-check.yml` running `src/sessions/claude-adapter.live.test.ts`) `cat`s a `.env`
  in an unregistered folder under an open profile and expects it refused, so a Claude Code release that lists the
  glob but doesn't enforce it gets a red verdict, which the daemon reads before adopting the release.

## Why

The hard limit is reading secrets. A closed-by-default base made a chat refuse `ls ~/Projects/agent-os`, which
Claude Code in the builder's terminal reads, with no secret in it. Opening what Claude Code opens and closing what
holds a secret gives the same reach on the same limit (`decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md`),
and credential stores stay unreadable (`decisions/2026-11-12-what-the-builder-allows-runs-as-in-claude-code.md`).

The security rule's "never deny individual secrets inside an otherwise open tree" had a reason: a deny list leaks
what it forgets. Here the leak is bounded three ways: the name globs close every `.env*` and `.dev.vars*` name
anywhere (proven enforced on Claude Code 2.1.337, and by the release check on every later one), `~/Library` and
`/Volumes` are closed whole, and the credential list is one line to extend.

Probed on the pinned Claude Code 2.1.337: a glob string in `denyRead` is enforced and matches paths made later; a bad
string doesn't turn the sandbox off, and each entry is enforced alone, so the failure the whole-profile drop
decision guarded against doesn't occur; a value Claude Code's schema rejects fails the start loudly. What remains is
a future release that lists a glob it doesn't enforce, which the start check can't see and the release check does.

- **Scope `projects` for Claude** was the card's rule while a dropped glob was thought invisible; the probe showed
  each entry enforces alone, so `machine` stands.
- **Walking only the session's project** was turned down: a sibling project's `.env` is the secret a chat is
  likeliest to reach once `/` is open.
- Cost if wrong: a credential store missed is readable to a chat's commands (the judge still watches for probing);
  one line closes it. A walk adds a start cost per registered project: a timestamp check of each folder, and a
  listing of those that changed (`decisions/2026-12-17-a-chat-start-lists-only-the-folders-that-changed.md`).

## Imports

A chat's instructions expand `@path` imports as Claude Code does, and each target is judged by the chat's own
read set (`importRefusal` over its `FileAccessContext`, a Full access relay's built for judging only), so an import
never reads what the chat's Read would refuse: secrets, protected files and toolchain secrets stay out. Lanes,
reviewers, Radar runs and the reporter expand none: their instructions are unchanged. A file in lane-writable ground
imports only from inside its own checkout, so what a lane can write never points the prompt at the Mac.
