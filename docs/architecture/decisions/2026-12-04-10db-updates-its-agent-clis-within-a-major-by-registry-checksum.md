# 10db updates Claude Code and Codex within a major by the registry's checksum; a new major needs a reviewed pin

- **Date:** 2026-12-04
- **Supersedes:** `decisions/2026-11-08-10db-runs-pinned-copies-of-codex-and-claude-code.md` (its rule that only a
  reviewed checksum in the repository moves the release 10db runs, and its "Upgrading the copy by itself" refusal;
  the rest of it, where copies live, how they are installed and verified, refusal, the builder's own installs and
  the sandbox deny, still holds)

## Decision

- **Two kinds of trust.** A minor or patch release of Claude Code or Codex is trusted by the checksum the npm
  registry publishes for its `darwin-arm64` download (`dist.integrity`), read over TLS from `registry.npmjs.org`.
  A new major is trusted only by a reviewed pin in `apps/daemon/src/environment/agent-pins.ts`
  (`*_VERIFIED_ON` and `*_SHA512`), as before. The major is the first number of the version, so Codex's `0.x`
  minors (0.167 to 0.170) are adopted by themselves.
- **The pin is the floor and the major gate.** A release is adopted only when it is later than the one running
  and has the pin's major. An adopted release is used only while it is later than the pin and of its major
  (`effectiveRelease`), so a 10db update that moves the pin past it wins, and a pin to a new major drops it.
- **The checks a release passes before new sessions use it.** The daemon's existing release poll (every 6
  hours, on a recheck, when the switch is turned on, and once when the tools connect at start) asks npm for each
  tool's `latest`. A candidate is: fetched from the registry with its integrity read from the version's own
  document, which must name that version and a `sha512-` checksum; installed into its own folder by the same
  install as a pinned copy (tarball checksum, unpacked file digests, read-only modes); run with `--version`, which
  must print that release; and tried on an account (`accounts/agent-trial.ts`): the first ready account whose
  harness runs this tool, the default first (Claude Code for a Claude plan, Bedrock or an API key; Codex for a
  ChatGPT plan), probed with the candidate path, and refused when the account check refuses what the candidate
  read. A Keychain that can't be read skips that account. With no ready account for the tool the trial
  passes, so a release adopts on `--version` alone; the account check still runs before every session.
- **Running sessions finish on their copy.** Only new sessions take the adopted path. The session adapter keeps
  the adapter of every path it started a session on until the daemon stops.
- **The last good copy is the fallback.** `<data dir>/tools/adopted.json` (written through a temporary file and
  one rename, in the folder no lane can write) records per tool the adopted release, when, how many of its
  sessions crashed and whether one proved it, the copy before it
  (`fallback`) and a release set aside with its reason. Pruning keeps the running copy, the fallback and the pin's
  copy; a copy two adoptions back is removed, even while a long session still runs from it.
- **A release that fails is set aside.** A failed check records it as set aside with a plain reason and keeps
  the copy that was running: a registry document that names another version or no sha512, a download whose
  checksum differs or that can't be unpacked, `--version` failing or printing another release, or the account
  check refusing. A check that could not be made is not a failed check: when the registry document or the
  download can't be fetched (no network, a timeout, a document not published yet), or the account can't be
  read, nothing is recorded, no card is raised, and the next poll tries the release again, with no limit on how
  often.
- **A release that keeps crashing sessions is rolled back.** Each session on the adopted copy reports what its
  end says about the copy. It is _proved_ by a turn that finished (not one that ended in an error) or by a
  completed session. It _crashed_ when it ended in an error with no finished turn, or when it was refused before
  any prompt was handed over: a sandbox refusal, a billing refusal or an account refusal before the prompt is
  what a copy that can't start a session produces (Codex's start steps after the account read, or a Claude Code
  that dies before naming its account). A stop, a rate limit, a model refusal and a refusal after the prompt
  say nothing about the copy and are not counted. When 3 sessions crash before one is proved, 10db goes back to
  the fallback and sets the release aside with the reason "it kept crashing sessions"; once one is proved, the
  release is kept for good. The count and the proof are kept in `adopted.json`, so a restart between crashes
  (10db's own update, a reboot) does not reset them. A copy rolled back to that was itself adopted is taken as
  proved, since sessions ran on it until the newer release came. A set-aside release is not tried again until
  the builder presses Fetch It Again (Settings › Updates › Harnesses, or the agent's one Inbox card), or a later
  release comes out; once a reviewed pin reaches it, it is no longer shown.
- **A new major only shows.** It is not adopted. Settings says "<Tool> <version> is out; it comes with a reviewed
  10db update", and Renovate opens the pin's PR for it (minor and patch updates of both packages are turned off in
  `renovate.json`). Its live test runs before that PR merges, as before.
- **The switch.** "Update Claude Code and Codex by itself" (`AGENT_UPDATE_SWITCH`, app setting
  `agent_update.enabled`) sits in Settings › Updates with "Update 10db by itself" and is on by default. Off, a
  newer release is only shown and the copy that runs stays where it is.
- **The reviewed tool list stays on the pin.** `guard/reviewed-tools.ts` is reviewed with each pin bump, not with
  an adoption, so a tool that first appears in an adopted release is not on it and goes to the judge.
- **The Codex warning compares majors.** The system check warns about Codex only when the running copy's major
  differs from the pin's.

## Why

Renovate was meant to keep the pins current but never opened one, so Claude Code and Codex fell behind while
every Claude Code and Codex user outside 10db took each release as it shipped. The builder decided on 2026-12-03
that 10db should keep its agent CLIs current by itself, as it does itself. When in doubt 10db does what Claude
Code does, and Claude Code updates itself from the same registry with the same checksum.

The registry's checksum over TLS is what every npm install trusts. It proves the download is the release npm
published; it does not prove 10db works on it. The checks before adoption (`--version`, an account check on the
candidate) and the crash rollback catch a release that installs but cannot run sessions, and a major, where a
breaking change in flags or output is expected (as 0.156 showed for Codex), still waits for the live test.

Turned down:

- **Adopting majors too.** A major is where breaking changes land; only the live test proves 10db's flags and
  parsing still work, and CI never runs it.
- **Requiring a ready account to adopt.** A builder with no account of one harness would never move that tool;
  every session already runs the account check, and the crash rollback covers a copy that can't run.
- **Setting a release aside after several polls that could not reach it.** A Mac offline for a day would raise
  the card a dropped connection must not; a release that can never be reached costs one quiet try per poll, and
  the copy that runs stays.
- **Running a live session as the trial.** It bills the builder's account for every release.
- **Counting only sessions that end in an error.** A release that can't start a session ends its sessions as a
  refusal before the prompt (Codex) or a billing refusal with no account read (Claude Code), so it would never
  be rolled back and every later session would be refused on it.
- **Telling a crash from a start refusal the builder's settings caused.** From outside they look the same. A
  project whose settings fail the billing check just after an adoption can roll back a good release after 3
  refused starts; the cost is small, since the last good copy runs and Fetch It Again brings the release back.
- **Moving the reviewed tool list with each adoption.** The list is what a person reviewed; follow-up
  "Reviewed tool list follows adopted Claude Code releases" decides how it should move.
