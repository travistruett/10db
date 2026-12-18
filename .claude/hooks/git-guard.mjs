#!/usr/bin/env node
// PreToolUse guard for Bash commands in this repository: the entry point Claude Code and Codex
// start (`.claude/settings.json`, `.codex/config.toml`). The rules are in `git-guard-rules.mjs`.
// With --codex it is Codex's PreToolUse and PermissionRequest hook, and judges only inside a Codex
// sub-agent.
// Fail-open: any parse problem or internal error allows the command, because a broken guard must
// never wedge a session. Kill switch: TENDB_GIT_GUARD=off in the environment Claude Code or Codex
// starts with. A Bash command can't set it for the hook, and there is no kill-switch file an agent
// could write.
import { readFileSync } from 'node:fs';
import { hookAnswer } from './git-guard-rules.mjs';

function main() {
  if (process.env.TENDB_GIT_GUARD === 'off') return;
  const codex = process.argv.includes('--codex');
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const output = hookAnswer(input, { codex });
  if (output) process.stdout.write(JSON.stringify(output));
}

try {
  main();
} catch {
  // Fail open: a guard bug must never block work.
}
process.exitCode = 0;
