import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createThrowawayRepo } from './fixtures';
import { repoRoot } from './workspace';

const HOOK = resolve(repoRoot, '.claude/hooks/pr-title.mjs');

// A denied or valid title runs the hook and then commitlint, two node processes a row, and a loaded
// machine stretches a table well past its idle time: the cap is a ceiling for a hang.
const TABLE = { timeout: 600_000 };

const LONG = `fix(daemon): ${'x'.repeat(97)}`;

/** The hook's denial reason for a command, or null when it lets the command run. */
function denial(command: string): string | null {
  const result = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      cwd: repoRoot,
      tool_input: { command },
    }),
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '' },
    cwd: repoRoot,
  });
  expect(result.status, result.stderr).toBe(0);
  if (result.stdout.trim() === '') return null;
  const { hookSpecificOutput } = JSON.parse(result.stdout) as {
    hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
  };
  expect(hookSpecificOutput.permissionDecision).toBe('deny');
  return hookSpecificOutput.permissionDecisionReason;
}

describe('the pull request title hook', () => {
  it("denies a title commitlint rejects, with commitlint's message and the length", TABLE, () => {
    const rows: readonly (readonly [command: string, rule: string])[] = [
      [`gh pr create --draft --title '${LONG}' --body 'b'`, 'header-max-length'],
      [`git push && gh pr create --title="${LONG}"`, 'header-max-length'],
      [`gh pr edit 12 -t 'feature: add a thing'`, 'type-enum'],
      [`gh pr create -t'fix(nope): add a thing'`, 'scope-enum'],
      [`gh pr new -dt $'fix(nope): add a thing'`, 'scope-enum'],
      [`gh pr edit https://github.com/ttruett/10db/pull/3 -t 'fix(nope): x'`, 'scope-enum'],
      [`GH_PAGER= gh --repo ttruett/10db pr edit 12 --title fix\\(nope\\):\\ x`, 'scope-enum'],
      [
        `url=$(gh pr create --body "$(cat <<'EOF'\nIt's a "body") with (parens\nEOF\n)" --title 'Add a thing')`,
        'type-empty',
      ],
      [
        `gh pr create --body-file - --title 'Add a thing' <<'EOF'\ndon't stop\nEOF`,
        'subject-empty',
      ],
    ];
    for (const [command, rule] of rows) {
      expect.soft(denial(command), command).toContain(`[${rule}]`);
    }
    expect(denial(`gh pr create --title '${LONG}'`)).toContain('110 characters');
  });

  it('lets a valid title, and a command it has no title for, run', TABLE, () => {
    const rows = [
      `gh pr create --title 'fix(daemon): close the db on shutdown' --body 'b'`,
      `gh pr edit 12 -t "docs: say why"`,
      `gh pr create --fill`,
      `gh pr edit 12 --body '--title nope'`,
      `gh pr view 12 --json title`,
      `gh issue create --title 'Add a thing'`,
      `echo gh pr create --title nope`,
      `# gh pr create --title nope`,
      `cat <<'EOF'\ngh pr create --title nope\nEOF`,
      `gh pr create --title "$TITLE"`,
      `gh pr create --title "$(git log -1 --format=%s)"`,
      `gh pr create -R someone/else --title 'Add a thing'`,
      `GH_REPO=someone/else gh pr create --title 'Add a thing'`,
      `export GH_REPO=someone/else && gh pr create --title 'Add a thing'`,
      `gh pr edit https://github.com/someone/else/pull/3 --title 'Add a thing'`,
      `cd "$OTHER" && gh pr create --title 'Add a thing'`,
      `pushd ../else && gh pr create --title 'Add a thing'`,
      `cd - && gh pr create --title 'Add a thing'`,
      `gh pr create --title 'Add a thing`,
    ];
    for (const command of rows) expect.soft(denial(command), command).toBeNull();

    // Another project's pull request follows that project's rules, not these.
    const other = createThrowawayRepo('10db-pr-title');
    try {
      expect(denial(`cd -- ${other.dir} && gh pr create --title 'Add a thing'`)).toBeNull();
    } finally {
      other.remove();
    }
  });

  it('is wired into the Bash PreToolUse hooks', () => {
    const settings = JSON.parse(
      readFileSync(resolve(repoRoot, '.claude/settings.json'), 'utf8'),
    ) as { hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] } };
    const commands = settings.hooks.PreToolUse.filter((entry) => entry.matcher === 'Bash').flatMap(
      (entry) => entry.hooks.map((hook) => hook.command),
    );
    expect(commands).toContain('node "$CLAUDE_PROJECT_DIR/.claude/hooks/pr-title.mjs"');
  });
});
