# An approved commit writes only its own branch's ref, and its hooks get the builder's identity, not their git config

- **Date:** 2026-12-03
- **Amends:** `decisions/2026-11-12-what-the-builder-allows-runs-as-in-claude-code.md` (what an approved commit
  or merge may write under `refs/` and `logs/`, and how it gets the builder's identity)

## Decision

A pass's commit or merge the builder allowed still runs inside the gate's sandbox (`git/run-as-builder.ts`,
`sandbox/gate-sandbox.ts`). What changes:

- **Refs.** The git dir's `refs`, `logs`, `reftable` and `packed-refs` are closed to writes as whole subtrees.
  Four exact files reopen: the current branch's ref (`refs/heads/<branch>`), its lock (`<branch>.lock`, which git
  renames onto it), its reflog (`logs/refs/heads/<branch>`) and `logs/HEAD` (`branchWrites`). Any other name
  under `refs/` is closed, whether it is a new branch, a new namespace or `MAIN` beside a packed `main` on
  case-insensitive APFS. The daemon makes the branch's ref and reflog folders before the call, because the
  sandboxed git can't make them for a branch that is only packed. A branch name that would leave `refs/heads`
  is refused. A contained call runs with `gc.auto=0` and `maintenance.auto=false`.
- **The srt field that does it.** 10db's patch of srt (`patches/@anthropic-ai__sandbox-runtime@0.0.81.patch`)
  adds `filesystem.allowWriteWithinDeny`: literal paths rendered as
  `(allow file-write* file-write-unlink file-write-create (literal …))` in both spellings, after every write
  deny and move-blocking deny. The allow is literal, so the deny still holds for every other name in the
  subtree. It names create and unlink beside `file-write*` because srt's own notes (its re-allow for write
  roots) say a later wildcard allow does not override an earlier deny of a specific operation, and the
  move-blocking deny names those two on the closed subtree; git creates a ref's lock and renames it onto the
  ref. srt refuses the field off macOS, as it does `denyReadData`.
  The profile (`LaneProfileInput.writeAllowsWithinDeny`) refuses an entry that is not strictly under a
  `denyWrites` entry. No lane profile sets it, since Claude Code's sandbox has no such field.
- **Reftable.** A checkout whose `extensions.refStorage` is anything but `files` is refused with a reason,
  because a reftable store is one set of files that every ref shares.
- **Identity.** The daemon reads the builder's global config outside the sandbox by running
  `git config --global --includes -z --list` with `HOME` set to the builder's home and `GIT_DIR` set to the
  checkout, so an `includeIf` for this checkout applies. It keeps only `CARRIED_GLOBAL_KEYS`
  (`git/carried-git-config.ts`): identity, `core.hookspath`, line-ending and quoting keys, commit and merge
  style, and `i18n.commitencoding`. The gate writes them read-only in the run's temp dir as `GIT_CONFIG_GLOBAL`
  and closes that file to writes. The builder's config files are never opened in the sandbox. A URL rewrite, an
  HTTP header, a credential helper, an include or a signing key never reaches a hook.
- **Signing.** When git config (any scope, with the builder's home) sets `commit.gpgsign`, the call is refused
  with a reason unless it carries `--no-gpg-sign`, `--ff-only`, `--squash` or `--abort`. The guard now offers
  `--no-gpg-sign` on a pass's commit and merge (`guard/pass-git.ts`).

Provider parity: these calls run in the daemon for every provider, so they behave the same on each.

## Why

- PR #592 closed every branch ref the daemon listed, plus `main` and the base branch, and every namespace under
  `refs/` that existed when the call started. A hook could still create a new branch ref or a new namespace. It
  could also write `refs/heads/MAIN` where `main` was only packed: on case-insensitive APFS the next approved
  call would read that as `main`.
- Seatbelt has no glob complement and srt's sets don't negate, so "every name but this one" has to be a
  closed subtree with exact allows after it. That is the same kind of patch as `denyReadData`.
- Turned down: checking the refs after the run and restoring them, which lets a hook create a ref and only
  undoes it afterwards; and running git outside the sandbox with the hooks inside, which redesigns #592.
- The global config was opened whole so the commit had an author. Any token in a URL rewrite there was then
  readable by the hooks, which run the agent's code. The includes it named also lay outside the sandbox's
  reads, so an `includeIf` identity failed.
- The signing key (a gpg agent, an ssh agent or a keychain) is outside the sandbox by design, so a signing
  config made every approved commit fail with git's own error. A refusal with the way out is plainer. Signing
  the commit outside the sandbox after its hooks have run is a follow-up.
