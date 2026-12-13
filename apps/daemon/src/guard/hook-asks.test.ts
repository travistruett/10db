import { homedir } from 'node:os';
import { ClaimKind, DEFAULT_HAZARDS, JudgeKind } from '@10db/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { judgePreToolUse, protectedPaths, type FileAccessJudge } from './index';

const repo = tempDir('hook-asks-repo');
afterAll(() => {
  repo.cleanup();
});

type Claims = readonly { readonly kind: ClaimKind; readonly name: string }[];
const AREA: Claims = [{ kind: ClaimKind.Area, name: 'all' }];
const ALL_HAZARDS: Claims = [
  ...AREA,
  { kind: ClaimKind.Hazard, name: 'deps' },
  { kind: ClaimKind.Hazard, name: 'migrations' },
];

const access: FileAccessJudge = {
  read: () => 'ok',
  write: () => 'ok',
  readAsk: (_tool, input) =>
    JSON.stringify(input).includes('outside') ? { reason: 'outside' } : null,
  writeAsk: (path) => (path.includes('.mcp.json') ? 'a Claude Code config path' : null),
};

function pre(
  toolName: string,
  toolInput: unknown,
  claims: Claims = AREA,
  fileAccess?: FileAccessJudge,
) {
  return judgePreToolUse({
    judge: JudgeKind.Rules,
    coveredByAllowRule: false,
    toolName,
    toolInput,
    repoPath: repo.path,
    areas: [{ name: 'all', globs: ['**'] }],
    hazards: DEFAULT_HAZARDS,
    claims,
    readOnly: false,
    delivery: 'pull_request',
    protectedPaths: protectedPaths({
      dataDir: '/tmp/10db-data',
      home: homedir(),
      loginConfigDir: '/tmp/login',
    }),
    ...(fileAccess ? { fileAccess } : {}),
  }).decision;
}
const bash = (command: string, claims: Claims = AREA) => pre('Bash', { command }, claims);

describe('tools that act outside the sandbox proxy, and the file tools', () => {
  it('asks about a tool outside the proxy and a file the file-access judge asks about', () => {
    const rows: [string, string, unknown, 'allow' | 'ask'][] = [
      ['a web search', 'WebSearch', { query: 'x' }, 'ask'],
      ['a repo MCP tool', 'mcp__docs__search', {}, 'ask'],
      ['listing MCP resources', 'ListMcpResourcesTool', {}, 'ask'],
      ['reading an MCP resource', 'ReadMcpResourceTool', {}, 'ask'],
      ["10db's own MCP tool", 'mcp__10db__complete_step', {}, 'allow'],
      ['a plain file read', 'Read', { file_path: `${repo.path}/a.ts` }, 'allow'],
      [
        'a read outside what lanes may read',
        'Read',
        { file_path: `${repo.path}/outside/x` },
        'ask',
      ],
      ['a search outside', 'Grep', { pattern: 'x', path: `${repo.path}/outside` }, 'ask'],
      ['a claude-protected write', 'Edit', { file_path: `${repo.path}/.mcp.json` }, 'ask'],
      [
        'a notebook edit of a config path',
        'NotebookEdit',
        { notebook_path: `${repo.path}/sub/.mcp.json` },
        'ask',
      ],
      ['an ordinary write', 'Write', { file_path: `${repo.path}/a.ts` }, 'allow'],
    ];
    for (const [name, tool, input, expected] of rows) {
      expect.soft(pre(tool, input, ALL_HAZARDS, access), name).toBe(expected);
    }
  });

  it('asks for nothing about files without a file-access judge', () => {
    expect(pre('Read', { file_path: `${repo.path}/outside/x` }, ALL_HAZARDS)).toBe('allow');
  });
});

describe('a tool the classifier may not decide is handed to the broker', () => {
  it('asks about every tool not reviewed for the classifier, and allows the reviewed ones', () => {
    for (const tool of [
      'EnterWorktree',
      'ExitWorktree',
      'CronCreate',
      'ScheduleWakeup',
      'RemoteTrigger',
      'PushNotification',
      'SendMessage',
      'LSP',
      'SomeToolAddedLater',
    ]) {
      expect.soft(pre(tool, {}, ALL_HAZARDS), tool).toBe('ask');
    }
    const reviewed: [string, unknown][] = [
      ['Task', { description: 'x', prompt: 'y' }],
      ['Agent', { description: 'x', prompt: 'y' }],
      ['TodoWrite', { todos: [] }],
      ['Skill', { skill: 'x' }],
      ['AskUserQuestion', { questions: [] }],
      ['BashOutput', { bash_id: '1' }],
      ['KillShell', { shell_id: '1' }],
      ['NotebookRead', { notebook_path: 'notebook.ipynb' }],
      ['mcp__10db__complete_step', {}],
    ];
    for (const [tool, input] of reviewed) {
      expect.soft(pre(tool, input, ALL_HAZARDS), tool).toBe('allow');
    }
  });
});

describe('background loops ask whatever the task has claimed', () => {
  it('asks about a loop the shell or the tool backgrounds, and a Monitor of one', () => {
    const rows: [string, Record<string, unknown>, 'allow' | 'ask'][] = [
      ['a backgrounded busy loop', { command: '(while :; do :; done) &' }, 'ask'],
      [
        'yes behind run_in_background',
        { command: 'yes > /dev/null', run_in_background: true },
        'ask',
      ],
      ['the same loop in the foreground', { command: 'yes > /dev/null' }, 'allow'],
    ];
    for (const [name, input, expected] of rows) {
      expect.soft(pre('Bash', input, ALL_HAZARDS), name).toBe(expected);
    }
    for (const command of ['yes > /dev/null', 'while :; do :; done', '(while true; do :; done)']) {
      expect.soft(pre('Monitor', { command }, ALL_HAZARDS), `Monitor of ${command}`).toBe('ask');
    }
  });
});

describe('a Monitor command is judged as a Bash command', () => {
  it('refuses through Monitor what it refuses through Bash', () => {
    for (const command of [
      'git push --force origin main',
      'gh pr merge 1 --admin',
      'npm publish',
      'git reset --hard HEAD~3',
      'git commit --no-verify -m x',
      'pnpm add x',
    ]) {
      expect.soft(bash(command), `Bash: ${command}`).toBe('deny');
      expect.soft(pre('Monitor', { command }), `Monitor: ${command}`).toBe('deny');
    }
  });
  it('lets a plain Monitor command through: it runs inside the sandbox like Bash', () => {
    expect(pre('Monitor', { command: 'tail -f out.log' })).toBe('allow');
  });
  it('asks about a Monitor with a socket, no command or a backgrounded loop', () => {
    const rows: [string, Record<string, unknown>][] = [
      ['a socket key', { command: 'tail -f out', ws: 'wss://example.org' }],
      ['no command', { description: 'x' }],
      ['a backgrounded loop', { command: '(while :; do :; done) &' }],
    ];
    for (const [name, input] of rows) expect.soft(pre('Monitor', input), name).toBe('ask');
  });
});

describe('a hazard spelled around a redirection or a quote is still that hazard', () => {
  it('asks or refuses until the hazard is claimed', () => {
    for (const command of [
      'pnpm 2>/dev/null add x',
      'pnpm >/dev/null add x',
      'pnpm > /dev/null add x',
      'pnpm 2>/dev/null db:migrate',
      "pnpm add '2>/dev/null' x",
      'pnpm ">" add x',
      "pnpm '2>/dev/null' add x",
      'pnpm {fd}>out add x',
      'pnpm 2 >f add x',
    ]) {
      expect.soft(bash(command), command).not.toBe('allow');
      expect.soft(bash(command, ALL_HAZARDS), `claimed: ${command}`).toBe('allow');
    }
  });
});

describe('a hazard run through another shell, wrapper or version is still that hazard', () => {
  it('is not allowed while the hazard is unclaimed', () => {
    for (const command of [
      "dash -c 'pnpm add x'",
      "ksh -c 'pnpm add x'",
      "csh -c 'pnpm add x'",
      "tcsh -c 'pnpm add x'",
      "fish -c 'pnpm add x'",
      "echo 'pnpm add x' | dash",
      'coproc pnpm add x',
      'taskpolicy -b pnpm add x',
      'xcrun pnpm add x',
      'npx --yes pnpm@9 add x',
      'pnpm dlx pnpm@9 add x',
      'npx npm@10 install',
      'npm x -- pnpm add x',
      'watch pnpm add x',
      'unbuffer pnpm add x',
      'chronic pnpm add x',
      'dotenv -- pnpm add x',
      `xcrun ${'-q '.repeat(20)}pnpm add x`,
    ]) {
      expect.soft(bash(command), command).not.toBe('allow');
    }
  });
});

describe('git, gh and publish are refused through wrappers and feeders', () => {
  it('refuses them behind a wrapper or a feeder, and not when they are only words', () => {
    for (const command of [
      'xcrun git push --force',
      'echo push --force | xargs git',
      'echo pr merge 1 --admin | xargs gh',
      'yarn npm publish',
      'git ls-files | xargs git log',
      'echo x | xargs -I{} git log {}',
      'echo x | parallel git log {}',
      'echo x | xargs gh api repos/x/y',
    ]) {
      expect.soft(bash(command, ALL_HAZARDS), command).toBe('deny');
    }
    for (const command of ['echo git push --force', 'grep -rn "git push" .']) {
      expect.soft(bash(command), command).toBe('allow');
    }
  });
});

describe('the hazard matcher reads script runners and aliases', () => {
  it('refuses each runner or alias of a hazard until it is claimed', () => {
    for (const command of [
      'pnpm run db:migrate',
      'pnpm --silent run db:migrate',
      'pnpm run-script db:migrate',
      'npm run db:migrate',
      'pnpm drizzle-kit generate',
      'npm r x',
      'npm rm x',
      'npm remove x',
      'npm update',
      'npm up',
      'npm in x',
      'npm it',
      'yarn',
      'yarn remove x',
      'yarn workspace a add x',
      'pnpm it',
      'pnpm ci',
      'pnpm install-test',
      'bun add x',
      'bun remove x',
      'bun install',
      'bun i',
      'bun update',
      'npm clean-install',
      'npm ic',
      'npm install-clean',
      'npm isntall-clean',
      'npm uni x',
      'npm unlink x',
      'npm udpate',
      'bun rm x',
      'bun a x',
      'pnpm rum db:migrate',
      'pnpm urn db:migrate',
      'npm rum db:migrate',
      'yarn workspace a run db:migrate',
    ]) {
      expect.soft(bash(command), command).toBe('deny');
      expect.soft(bash(command, ALL_HAZARDS), `claimed: ${command}`).toBe('allow');
    }
  });
});

describe('a deliberately deep chain of script-runner prefixes is still read', () => {
  const deep = `yarn ${'workspace a '.repeat(25)}${'run '.repeat(25)}db:migrate`;
  it('reads through every prefix', () => {
    expect(bash(deep)).toBe('deny');
    expect(bash(deep, ALL_HAZARDS)).toBe('allow');
  });
  it('never gives up quietly: past the limit the search throws, which the hook turns into a refusal', () => {
    const absurd = `yarn ${'workspace a '.repeat(3000)}db:migrate`;
    expect(() => bash(absurd)).toThrow(RangeError);
  });
});

describe('a hazard program with a word 10db cannot read asks while a hazard is unclaimed', () => {
  it('asks through Bash and Monitor, and allows once every hazard is claimed', () => {
    for (const command of [
      'x=add; pnpm $x lodash',
      'p=pnpm; $p add x',
      'pnpm ${X:-add} x',
      'pnpm $((0)) add x',
      'pnpm `echo add` x',
      'echo add x | xargs pnpm',
      'env pnpm $sub x',
      '$CMD --help',
      'for d in a b; do (cd $d && pnpm $verb x); done',
      "sh -c 'pnpm $verb x'",
      'pnpm {a,b} x',
      'pnpm {1..3}',
      'nice xargs pnpm',
      'timeout 5 xargs pnpm',
      'env xargs pnpm',
      'command xargs pnpm',
      'echo x | parallel pnpm',
      'parallel pnpm ::: add',
    ]) {
      expect.soft(bash(command), command).toBe('ask');
      expect.soft(pre('Monitor', { command }), `Monitor: ${command}`).toBe('ask');
      expect.soft(bash(command, ALL_HAZARDS), `claimed: ${command}`).toBe('allow');
    }
  });
});

describe('arithmetic over a name the command can rebind', () => {
  it('asks when a nameref can write the name arithmetic reads', () => {
    expect(bash("declare -n r=s; s=1; r='a[$(id)]'; echo $((s+1))")).toBe('ask');
  });

  it('asks when `jobs -x` runs a builtin that can write the name arithmetic reads', () => {
    expect(bash("OPTARG=1; jobs -x getopts a: o -a 'a[$(id)]'; echo $((OPTARG+1))")).toBe('ask');
  });

  it('asks when a glob in a declare may match a flag file that makes it a nameref', () => {
    expect(bash("touch ./-n; s=1; declare ?n r=s; r='a[$(id)]'; echo $((s+1))")).toBe('ask');
    expect(bash("touch ./-n; s=1; declare *n r=s; r='a[$(id)]'; echo $((s+1))")).toBe('ask');
  });

  it('allows a timing check over a name set only to numbers', () => {
    expect(bash('s=$(date +%s); make check; echo $(( $(date +%s) - s ))')).toBe('allow');
  });
});

describe('a word the shell fills in, only as an argument to a fixed program, is read', () => {
  it('allows it through Bash and Monitor', () => {
    for (const command of [
      // The three read-only checks lanes ran on 2026-11-01.
      'for f in packages/contracts/src/entities.ts packages/db/src/x.ts; do uptime | sed \'s/.*load/load/\'; s=$(date +%s); node scripts/check-changed.mjs --precheck -- "$f" > "$TMPDIR/pc.log" 2>&1; rc=$?; e=$(( $(date +%s) - s )); echo "$f rc=$rc e=$e"; done',
      'cd /work/tree; pnpm exec prettier --check apps/daemon/src/guard/*.ts 2>&1 | tail -5; pnpm exec eslint apps/daemon/src/guard; pnpm exec vitest run --root apps/daemon src/guard 2>&1 | grep x; sed -n 72p apps/daemon/AGENTS.md | cut -c1-900',
      "F=$(git status --short | awk '{print $2}'); pnpm exec prettier --check $F 2>&1 | tail -5; pnpm exec eslint $F",
      'pnpm exec prettier --check $F',
      'pnpm exec prettier --check "$f"',
      'pnpm exec eslint $F',
      'pnpm exec vitest run $F',
      'pnpm exec tsc -p $P',
      'pnpm exec node scripts/check.mjs $F',
      'pnpm --filter @10db/daemon test $F',
      'pnpm --filter @10db/daemon exec vitest run "$f"',
      'pnpm -r --filter=@10db/daemon lint $F',
      'env CI=1 pnpm exec prettier --check $F',
      'pnpm prettier --check $F',
    ]) {
      expect.soft(bash(command), command).toBe('allow');
      expect.soft(pre('Monitor', { command }), `Monitor: ${command}`).toBe('allow');
    }
  });
});

describe('a word the shell fills in that can pick the program or the pnpm subcommand still asks', () => {
  it('asks until every hazard is claimed', () => {
    for (const command of [
      'pnpm $SUB x',
      'pnpm exec $X y',
      '$P add z',
      'pnpm exec "$X" y',
      'pnpm exec prettier $F && pnpm $SUB x',
      'pnpm exec ${X} y',
      'pnpm exec $(echo prettier) $F',
      'pnpm exec drizzle-kit $x',
      'pnpm exec pnpm $x',
      'pnpm exec sh $F',
      'pnpm exec env $F',
      'pnpm exec xargs $F',
      'pnpm exec node $F',
      'pnpm exec {prettier,pnpm} $F',
      'pnpm exec prettier* $F',
      'pnpm --filter $P test',
      'pnpm --filter @10db/daemon $SUB x',
      'pnpm --filter @10db/daemon run $S',
      'pnpm run $S',
      'pnpm -r $SUB',
      'pnpm recursive $SUB',
      'pnpm dlx $X',
      'pnpm lint$S',
      'pnpm te$S',
      'echo x | xargs pnpm exec prettier $F',
    ]) {
      expect.soft(bash(command), command).toBe('ask');
      expect.soft(bash(command, ALL_HAZARDS), `claimed: ${command}`).toBe('allow');
    }
  });
});

describe('a word the shell fills in after a Python, Go or Ruby command that is no hazard is read', () => {
  it('allows it', () => {
    for (const command of [
      'python -m pytest tests/test_*.py',
      'uv run pytest -k $NAME',
      'poetry run pytest tests/*.py',
      'go test ./... -run $T',
      'go build -o $OUT ./cmd/x',
      'bundle exec rspec spec/**/*_spec.rb',
      'python scripts/gen.py --out $TMPDIR/x',
      'docker compose exec -T backend python -m pytest tests/*.py',
    ]) {
      expect.soft(bash(command), command).toBe('allow');
    }
  });
});

describe('a word the shell fills in that can spell a Python, Go or Ruby hazard still asks', () => {
  it('asks until every hazard is claimed', () => {
    for (const command of [
      'python manage.py $x',
      'python $x',
      'python -c $x',
      'uv $x',
      'uv run $x',
      'uv --directory $D lock',
      'uv run env $x',
      'uv run node $F',
      'uv run sh -c "$x"',
      'go mod $x',
      'bundle $x',
      'pip $x',
      'docker compose exec -T backend python manage.py $x',
      'docker compose exec -T backend sh -c "$x"',
      'watch python -m pytest $x',
    ]) {
      expect.soft(bash(command), command).toBe('ask');
      expect.soft(bash(command, ALL_HAZARDS), `claimed: ${command}`).toBe('allow');
    }
  });
});

describe('a command 10db cannot read asks while a hazard is unclaimed', () => {
  it('is not allowed until every hazard is claimed', () => {
    for (const command of ['~/bin/foo x', 'echo "unclosed']) {
      expect.soft(bash(command), command).not.toBe('allow');
      expect.soft(bash(command, ALL_HAZARDS), `claimed: ${command}`).toBe('allow');
    }
  });
});

describe('eval runs what it is given', () => {
  it('judges the words eval runs', () => {
    const rows: [string, 'allow' | 'ask' | 'deny'][] = [
      ["eval 'pnpm $X'", 'ask'],
      ['eval "$CMD"', 'ask'],
      ['nice eval "$CMD"', 'ask'],
      ["eval 'pnpm add x'", 'deny'],
      ['eval echo hi', 'allow'],
    ];
    for (const [command, expected] of rows) expect.soft(bash(command), command).toBe(expected);
  });
});

describe('quoted literals and ordinary commands pass', () => {
  it('allows them', () => {
    for (const command of [
      "pnpm --filter '@10db/*' test",
      "pnpm vitest run 'src/**/*.test.ts'",
      "pnpm exec eslint 'apps/**/*.ts'",
      "pnpm vitest -t 'parses [x]'",
      "pnpm exec tsx -e 'console.log({a:1})'",
      'grep -rn pnpm docs/*.md',
      'rg npm src/*',
      'echo pnpm add x',
      'pnpm typecheck && pnpm lint',
      'yarn --version',
      'pnpm --filter @10db/daemon exec vitest run src/x.test.ts',
      'grep -rn "$(pwd)" .',
      'cd "$DIR" && ls',
      'pnpm test 2>&1 | grep foo',
      'git status',
      'xargs wc -l < files.txt',
    ]) {
      expect.soft(bash(command), command).toBe('allow');
    }
  });
});
