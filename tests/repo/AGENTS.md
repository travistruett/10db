# tests/repo

Tests that enforce the root `AGENTS.md`'s rules. The git guard's detail lives here, beside
`src/git-guard.test.ts`, which checks it; the root keeps the rules and the ask-first list.

After splitting a slow suite, refresh the shard weights once the separate files have timings on
main. Before then each new file costs one second in the split, even if it runs for a minute.

Projects with `isolate: false` also register `tests/git-isolation.global.ts`. A shared worker can
reuse the first file's setup. Vitest stops workers with SIGTERM, so the project owns cleanup.
Between files, clear any writes to the private Git and XDG config and leave the same path usable.

## The git guard

`.claude/hooks/git-guard.mjs` (Claude Code; the entry point, which reads stdin and answers through
`git-guard-rules.mjs`'s `hookAnswer`) and `.codex/rules/default.rules` (Codex) enforce the root's git
rules, and the same guard runs as Codex's PreToolUse and PermissionRequest hook (`--codex`, declared in
`.codex/config.toml`) for Codex sub-agents. The list in the root's Git section asks first, with these
exceptions and judgments:

- The Claude guard's git rules apply to this repository: the checkout and every worktree of it,
  wherever it is, told by the git common directory they share with `CLAUDE_PROJECT_DIR`. A git call
  that certainly runs in another repository (by the session's directory, or a `cd` or `git -C` the
  guard can read) isn't judged at all, so no push, `reset --hard` or `--no-verify` there asks or is
  denied. A separate clone of 10db counts as another repository; GitHub's `main-protection` ruleset
  still holds its `main`. A call is judged as this repository's when the guard can't tell: a
  variable, `~` or missing path, a directory in no repository, `--git-dir`, `--work-tree`, a
  `GIT_DIR`-style variable anywhere in the command, a wrapper's directory option, no
  `CLAUDE_PROJECT_DIR`, or a `git config` that writes `--global`, `--system` or `--file` (or the
  file `GIT_CONFIG=` names). The `gh`,
  `make github-settings`, `.git/hooks` and pipe-into-a-shell rules don't look at the directory.
- By account: the Claude guard does this on a Claude plan, Bedrock and an API key alike. Codex (a
  ChatGPT plan) keeps its prefix rules, which can't tell repositories apart: `git push origin main`
  prompts in any repository, another one included, and `git -C <dir> push origin main` matches no
  rule, so it prompts neither for another repository nor for this one. A Codex sub-agent also gets
  the guard's scoping, with the checkout the guard script lives in as the project: in another
  repository the guard gives no verdict, so Codex's prefix rules prompt as in the main session.
- One exception, in the Claude guard and in a Codex sub-agent,
  and inside a worktree in `10db-worktrees.noindex/` (or the older `10db-worktrees/`) only: discarding named tracked files
  (`git checkout [<commit>] [--] <file>`, one side of a conflicted file with `--ours` or `--theirs`,
  `git restore <file>`) doesn't ask. It holds only where git runs: the
  command's cwd, or the directory that plain `cd <dir> &&` segments right before the git call lead
  to. `git -C <worktree>`, a `cd` joined by `;` or `||`, a `cd` the guard can't read or that
  CDPATH may redirect (a relative name without `./` or `../`), another command in the line, or any
  other way of pointing git elsewhere turns it off. Directories, globs, `.`, untracked paths and
  every `stash` still ask.
- `git checkout <word>` with no `--` changes branch or overwrites files, whichever git finds the word
  to be, so the Claude guard looks it up: a commit is a change of branch and never asks; a tracked
  path asks. A word it can't find (a branch only origin has, a shell variable) doesn't ask.
- A second exception, in the Claude guard, anywhere: a lone `git branch -D <branch>...` doesn't ask
  when each local branch's pull request has merged on GitHub (checked with `gh pr list`) and the
  branch tip is that pull request's head commit, so deleting it loses nothing. PRs are
  squash-merged, so `-d` refuses a merged branch. A branch with commits added after its pull
  request's head, an open or closed pull request, none, or a state the guard can't confirm (no
  network, no `gh`) still asks. The guard asks GitHub only for a deletion that would otherwise ask
  (never for a plain `-d`), and all its lookups for one command wait at most 20 s together; a branch not
  confirmed by then counts as unconfirmed. Codex has no such check; its rule always prompts.
- A bare `git push`, or one that names `HEAD`, is judged in the directory the command runs in: the Claude guard follows a
  `cd` (and `git -C`) earlier in the same command line, so `cd ../10db-worktrees.noindex/x && git push`
  on a feature branch doesn't ask, while a `cd` to a checkout on main, or to a path it can't read
  (a variable, substitution, `~`, glob, `pushd`, `eval`, a subshell, a `cd` that may not run, any
  `cd` after an `if`, loop, `case`, function or `{` group, a
  relative name without `./` or `../`, which CDPATH may redirect, or zsh's stack entries `+N` and
  `-N`),
  still asks, as does a push after a subshell, backtick substitution or `&` that follows a `cd`. This
  is separate from the discard exception above, which follows only `cd <dir> &&` and never `-C`. A
  push that names `HEAD` asks in the same places as a bare one.
- A commit with no pathspec takes the whole index, so the Claude guard denies it unless this same
  command's `git add` named everything staged. A merge that stopped on conflicts is the exception:
  git refuses a pathspec commit then, so
  `git add <every conflicted path> && git commit -m '...'` passes when no file it stopped on still
  holds a `<<<<<<<` or `>>>>>>>` line and every other staged path is one the merge brought in
  (`git diff --name-only HEAD...MERGE_HEAD`) or this command names. The conflicted paths are those
  still unmerged plus those an earlier `git add` resolved (the index's resolve-undo entries), so a
  retry passes too. Leaving one out, naming none, leaving markers, or a path staged after the merge
  stopped that the merge didn't bring in denies. Where a bare push (above) couldn't tell its
  directory, a CDPATH `cd src` among those, such a commit asks and reads no index, so other staged
  work does not deny it there: whoever answers checks the index (a subagent, or away, denies). One
  with nothing added is still denied. Codex's rules never stop a bare commit.
- The Claude guard compares an absolute path by its real path, so `/tmp/x` and `/private/tmp/x`,
  or a path through any other symlink, name the same file.
- Inside a subagent (the hook input carries `agent_id`), where nobody can answer, every ask in the
  Claude guard is a deny instead. Its reason keeps the rule, names a way that needs no approval
  where there is one, and otherwise says to stop and report the command as blocked; the main
  session still asks. A Codex sub-agent (its hook input carries `agent_id` too) gets the same: the
  guard's PreToolUse hook denies what the Claude guard would ask about or deny, with the same
  reason, before Codex prompts. When Codex's own rules prompt anyway, the PermissionRequest hook
  answers: it approves a discard of named files in the sub-agent's own worktree (the exception
  above), denies what the guard would ask about, and leaves every other prompt, a sandbox or
  network escalation among them, to Codex. The Codex main session gets nothing from the hook and
  prompts by its prefix rules as before; the away file doesn't reach it.
- Trusting the Codex hook: Codex runs a project hook only after the builder trusts it. At startup
  Codex shows "Hooks need review" for a new or changed hook; "Review hooks" or "Trust all and
  continue" trusts it, and `/hooks` manages it later. Until then Codex skips the hook without a
  word and its sub-agents prompt by the prefix rules as before. The trust covers the hook's entry in
  `.codex/config.toml`, not the script, so a change to `git-guard.mjs` needs no new trust and a
  change to the entry does. That makes the script a guardrail: the PermissionRequest entry lets it
  approve a Codex prompt, so an edit to it could widen what a sub-agent gets approved with no new
  review in Codex, and a pull request that touches it waits for the builder. A builder who wants the
  denies without any approval trusts only the PreToolUse entry, and the discard then prompts.
  Whether Codex 0.174 sends a sub-agent's execpolicy prompt to the PermissionRequest hook is not
  yet proven live; if it doesn't, the own-worktree discard still prompts there.
- While the builder is away the main session gets the same denies: `~/.10db/away` exists and was
  touched within a day (`touch ~/.10db/away` when the builder says they are going, `rm` it when
  they are back; it lapses on its own after a day). A deny then says to skip the command, note it
  for the builder and carry on. The file only turns asks into denies, so an agent may write it.
- The Claude guard fails open; only `TENDB_GIT_GUARD=off` in the environment
  Claude Code (or Codex) starts with disables it. It also asks before `gh pr merge --admin`, `gh api` writes
  to rulesets, environments, secrets or the repository's own settings, and `make github-settings`
  (or running `scripts/github-settings.mjs` directly).

## The pull request title hook

`.claude/hooks/pr-title.mjs` (Claude Code, checked by `src/pr-title-hook.test.ts`) lints the title of
`gh pr create` and `gh pr edit` (`--title` or `-t`) with `commitlint.config.js`, and denies one
commitlint rejects, with its messages and the title's length. The `pr-title` workflow stays the
backstop, so whatever the hook can't judge runs: a command it can't parse, a title the shell computes
(`"$TITLE"`, `$(...)`), a `gh` call inside `bash -c`, a pull request of another project (`-R`,
`GH_REPO`, a pull request URL, or a `cd` or cwd in another checkout), and one after a directory change
it can't follow (`cd "$DIR"`, `cd -`, `pushd`, `popd`).

Unlike the git guard, which imports only Node's built-ins and its own rules file, this hook runs
`commitlint.config.js` and the installed commitlint from the checkout, and a hook runs outside
Claude Code's Bash sandbox. So an edit to either runs unsandboxed at the next titled `gh pr create` or `edit`. That is the price of
linting with the repository's own rules; 10db's sandboxed lanes load no repository settings.

Codex has no mirror: a rule in `.codex/rules` matches a command's leading words against fixed strings,
so it can't read a title or run commitlint. A Codex session learns of a bad title from the workflow.

## Keeping CI and `make precheck` in step

- A test here that reads a package file as text lists its path in `READ_BY_REPO_TESTS` (a root file:
  `ROOT_READ_BY_REPO_TESTS`) in `scripts/check-changed.mjs`, or `make precheck` won't run it and the failure first
  shows in CI. A rule that scans all daemon source (`card-deciders`, `checkout-reads`, `card-changes-read`) is
  left to CI instead.
- Renaming or recounting required checks is a rollout (`decisions/2026-11-06-ci-splits-the-gate-into-required-jobs.md`):
  confirm `gh pr checks` shows exactly the new names; run `make github-settings` from the branch once it is current
  with main; merge at once; then push or edit the title of every open pull request, since a rerun replays the old
  workflow.
