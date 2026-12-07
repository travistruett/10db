# An edit is judged once, before the agent writes it, and the race after the check is accepted

- **Date:** 2026-11-30

## Decision

10db judges an edit's path once, in the `PreToolUse` hook, before the agent's own tool writes the file. It
resolves the path through links on every reading and refuses git state (any `.git` folder or gitfile, at any
depth, as written or by real path), protected real paths, and anything outside what the session may write
(`judgeWrite` in `apps/daemon/src/sandbox/file-access.ts`). The path it judges is the tool's own field
(`editPathOf` in `apps/daemon/src/guard/edit-path.ts`): `notebook_path` for NotebookEdit, `file_path` for
Edit, Write and MultiEdit.

The time between that answer and the write is not closed. A job the agent started in the background can swap a
folder on the path for a link after the check and before the write.

What that race reaches, per provider:

- **Claude (a Claude plan, Bedrock or an API key).** Claude Code's Edit, Write, MultiEdit and NotebookEdit write
  from Claude Code's own process, which runs outside the kernel sandbox; the sandbox wraps only the commands it
  runs through Bash. A write that wins the race lands wherever the swapped link points, with the builder's
  rights: a shell startup file, another checkout, anything the account can write. The kernel profile does not
  bound it.
- **ChatGPT/Codex.** Each file of an `apply_patch` reaches the same judge as an Edit (`guardCalls` in
  `apps/daemon/src/sessions/codex-guard.ts`), so the check and its window are the same. Whether Codex then
  writes the patch inside its own permission profile, which would hold a raced write to the lane's writable
  roots, is not established: the repository's research reads Codex's source as applying a patch inside the
  sandbox (`~/Agents/notes/10db/research/2026-11-12-trust-line-research.md`), and no live check of a raced link
  has been run. Until one is, treat a Codex edit's reach as the Claude one.
- **A chat the builder turned Full access on for** never calls the file-access judge
  (`decisions/2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`), so it has no
  check for a race to slip past.

How we'd know: only a raced write that lands in a checkout 10db watches is seen today. A write into that
checkout's agent or tool config, `.env` files or `.git` hooks, info or config raises a sensitive stray card (`apps/daemon/src/watcher/AGENTS.md`).
A write anywhere else goes unseen until a follow-up task re-resolves each edit's path after the call
(`PostToolUse`) and raises an Inbox item when the real path differs from the one judged.

## Why

1. **No hook can hold the path.** The hook answers yes or no and then the agent's own process opens the file.
   There is no way to hand it an opened descriptor, and no lock on a folder the sandboxed Bash can write.
2. **Closing it means 10db making every edit itself.** The only sure fix is for 10db to write the file
   (resolving each part with `O_NOFOLLOW` and `openat`) in place of Claude Code's and Codex's edit tools. That
   is a restriction Claude Code lacks, rebuilt for every provider, and it would replace the tools agents are
   trained on.
3. **Claude Code's own permission check has the same window.** Its rules are also checked before its write.
4. **Using it takes intent.** The agent has to race its own background job against its own edit. 10db trusts the
   developer and contains the agent; this is a gap in the containment, which is why it is written down here
   with its reach, and why the detection is a follow-up rather than a footnote.

Turned down:

- **`Edit(**/.git/**)` deny rules.** They are one more check before the write, with the same window, and they
  could not follow a link at all.
- **10db applying every edit itself** (reason 2).

Deferred:

- **Running the agent's own process under a kernel profile that limits its file writes.** That would bound
  where a raced write lands, for every edit tool at once. It changes what Claude Code itself may touch (its
  config, its transcripts, its caches), so it needs its own design and a check per provider.
