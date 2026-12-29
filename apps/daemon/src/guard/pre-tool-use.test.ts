import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ClaimKind, DEFAULT_HAZARDS, JudgeKind } from '@10db/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { laneRefusedTools } from '../permissions';
import { answerUnattended, judgePreToolUse, protectedPaths } from './index';

const repo = tempDir('pre-tool-use-repo');
const data = tempDir('pre-tool-use-data');
const login = tempDir('pre-tool-use-login');
afterAll(() => {
  repo.cleanup();
  data.cleanup();
  login.cleanup();
});

type Claims = readonly { readonly kind: ClaimKind; readonly name: string }[];

const AREA: Claims = [{ kind: ClaimKind.Area, name: 'repo' }];
const MIGRATIONS: Claims = [...AREA, { kind: ClaimKind.Hazard, name: 'migrations' }];
const DEPS: Claims = [...AREA, { kind: ClaimKind.Hazard, name: 'deps' }];
const EVERY_HAZARD_COMMAND: Claims = [...MIGRATIONS, { kind: ClaimKind.Hazard, name: 'deps' }];

function judge(
  toolName: string,
  toolInput: unknown,
  claims: Claims = AREA,
  extra: Partial<Parameters<typeof judgePreToolUse>[0]> = {},
) {
  return judgePreToolUse({
    judge: JudgeKind.Rules,
    coveredByAllowRule: false,
    readOnly: false,
    ...extra,
    toolName,
    toolInput,
    repoPath: repo.path,
    areas: [{ name: 'repo', globs: ['**'] }],
    hazards: DEFAULT_HAZARDS,
    claims,
    protectedPaths: protectedPaths({
      dataDir: data.path,
      home: homedir(),
      loginConfigDir: login.path,
    }),
  });
}

const MONITOR = { description: 'watch', timeout_ms: 60_000 };

describe('judgePreToolUse', () => {
  it('asks about what the broker must see, refuses what the guard refuses, and allows the rest', () => {
    const rows: [string, string, unknown, Claims, 'allow' | 'ask' | 'deny'][] = [
      // A hazard 10db can't read could be one the lane hasn't claimed: the broker must see it.
      [
        'a hazard behind a variable',
        'Bash',
        { command: 'SUB=add; pnpm $SUB left-pad@1.3.0' },
        AREA,
        'ask',
      ],
      ['a program named by a variable', 'Bash', { command: '$PM add left-pad' }, AREA, 'ask'],
      ['a program named by a glob', 'Bash', { command: '/usr/bin/p?pm add x' }, AREA, 'ask'],
      [
        'a hazard behind a variable, with only deps claimed: it could be pnpm db:migrate',
        'Bash',
        { command: 'SUB=add; pnpm $SUB left-pad@1.3.0' },
        DEPS,
        'ask',
      ],
      [
        'a hazard behind a variable, with every hazard that has commands claimed',
        'Bash',
        { command: 'SUB=add; pnpm $SUB left-pad@1.3.0' },
        EVERY_HAZARD_COMMAND,
        'allow',
      ],
      // A hazard spelled out is the guard's own refusal, as ever.
      ['a hazard spelled out', 'Bash', { command: 'pnpm add left-pad@1.3.0' }, AREA, 'deny'],
      [
        'drizzle-kit generate without the migrations claim',
        'Bash',
        { command: 'pnpm exec drizzle-kit generate' },
        AREA,
        'deny',
      ],
      // The kinds of command that raised cards on 2026-10-30 are left to the permission mode.
      [
        'drizzle-kit generate holding the migrations claim',
        'Bash',
        { command: 'pnpm exec drizzle-kit generate' },
        MIGRATIONS,
        'allow',
      ],
      [
        'a grep with a quoted $',
        'Bash',
        { command: "grep -n 'fixture$' README.md" },
        AREA,
        'allow',
      ],
      [
        'diff3 in the temp dir',
        'Bash',
        { command: 'diff3 "$TMPDIR/d3-mine" "$TMPDIR/d3-base" "$TMPDIR/d3-theirs"' },
        AREA,
        'allow',
      ],
      ['a plain test run', 'Bash', { command: 'pnpm test' }, AREA, 'allow'],
      ['a script in the checkout', 'Bash', { command: 'bash probe.sh' }, AREA, 'allow'],
      // A protected settings file is asked about by Claude Code's ask rule, not here.
      [
        'a dotfile under an area of **',
        'Write',
        { file_path: join(repo.path, '.mcp.json'), content: '{}' },
        AREA,
        'allow',
      ],
      // WebSearch runs from Claude Code's own process, so the broker sees it.
      ['WebSearch', 'WebSearch', { query: 'drizzle-kit generate custom migration' }, AREA, 'ask'],
      [
        'a read in the checkout',
        'Read',
        { file_path: join(repo.path, 'README.md') },
        AREA,
        'allow',
      ],
      // Monitor and WebFetch can reach a host from Claude Code's own process, outside the sandbox's
      // network proxy and its per-host cards, and a Monitor command is not judged here.
      [
        "Monitor's WebSocket",
        'Monitor',
        { ...MONITOR, ws: { url: 'wss://example.net/' } },
        AREA,
        'ask',
      ],
      [
        'Monitor of a file',
        'Monitor',
        { ...MONITOR, command: 'tail -f /tmp/x.output | grep -m1 DONE' },
        AREA,
        'allow',
      ],
      // The guard judges a Monitor command as a Bash command.
      ['Monitor running a hazard', 'Monitor', { ...MONITOR, command: 'pnpm add x' }, AREA, 'deny'],
      [
        'WebFetch',
        'WebFetch',
        { url: 'https://example.net/', prompt: 'What is on the page?' },
        AREA,
        'ask',
      ],
      // In auto mode a command's own host list is reviewed by the classifier alone and widens the
      // sandbox's hosts with no card; in default mode Claude Code ignores it.
      [
        'a command with its own host list',
        'Bash',
        { command: 'curl https://example.net/', allowed_domains: ['example.net'] },
        AREA,
        'deny',
      ],
      [
        'a Monitor with its own host list',
        'Monitor',
        { ...MONITOR, command: 'curl https://example.net/', allowed_domains: ['example.net'] },
        AREA,
        'deny',
      ],
      [
        'a command with an empty host list',
        'Bash',
        { command: 'pnpm test', allowed_domains: [] },
        AREA,
        'allow',
      ],
      [
        "WebSearch's domain filter",
        'WebSearch',
        { query: 'drizzle-kit', allowed_domains: ['orm.drizzle.team'] },
        AREA,
        'ask',
      ],
    ];
    for (const [name, toolName, input, claims, decision] of rows) {
      expect.soft(judge(toolName, input, claims).decision, `${name}: ${toolName}`).toBe(decision);
    }
  });

  it('asks about a host list the project does not cover, where a card can answer it', () => {
    const hosts = new Set(['example.net', '[2001:db8::1]']);
    const hostListed = (host: string): boolean => hosts.has(host);
    const curl = (allowed_domains: unknown[], command = 'curl https://example.net/') =>
      judge('Bash', { command, allowed_domains }, AREA, { hostListed });
    // A listed host decides nothing, so the classifier still reads the command.
    expect.soft(curl(['example.net'])).toEqual({ decision: 'allow' });
    expect.soft(curl(['Example.net:443', '[2001:DB8::1]:443'])).toEqual({ decision: 'allow' });
    expect.soft(curl(['example.net', 'example.org']).decision).toBe('ask');
    expect.soft(curl(['example.net', 7]).decision).toBe('ask');
    expect.soft(curl(['example.org'], 'git push origin main').decision).toBe('deny');
    // Elsewhere the refusal promises no card, since none would come.
    const refused = judge('Bash', { command: 'curl x', allowed_domains: ['example.net'] });
    const words = refused.decision === 'deny' ? refused.reason : '';
    expect(words).toContain("allowed_domains can't open a host here");
    expect(words).not.toContain('card');
  });

  // Where Claude Code's auto mode judges the web, the call goes to its classifier, not a card.
  it('leaves the web to a native judge with the Web switch on, but not an MCP tool', () => {
    const rows: [string, string, unknown, 'allow' | 'ask'][] = [
      ['WebSearch, judged', 'WebSearch', { query: 'drizzle-kit generate custom' }, 'allow'],
      [
        'WebFetch, judged',
        'WebFetch',
        { url: 'https://example.net/', prompt: 'What is on the page?' },
        'allow',
      ],
      ['mcp__repo__x, judged', 'mcp__repo__x', {}, 'ask'],
    ];
    for (const [name, toolName, input, decision] of rows) {
      expect
        .soft(judge(toolName, input, AREA, { judge: JudgeKind.Native, webOn: true }).decision, name)
        .toBe(decision);
    }
  });

  // A session starts without a tool only where no call to it could run: the guard refuses it, or, in
  // a lane nobody watches, skips it. A card someone answers, or a skipped call the builder approved,
  // can let a call run, so leaving its tool out would take away a tool the session uses.
  it('starts a session without a tool only where no call to it could run', () => {
    for (const attended of [true, false])
      for (const readOnly of [true, false])
        for (const webOn of [true, false])
          for (const kind of Object.values(JudgeKind))
            for (const toolName of laneRefusedTools({
              readOnly,
              webOn,
              attended,
              approvedTools: [],
            })) {
              const verdict = judge(toolName, {}, AREA, { judge: kind, readOnly, webOn, attended });
              const answered = attended
                ? verdict
                : answerUnattended({
                    verdict,
                    judge: kind,
                    callKey: 'unapproved',
                    approvedKeys: [],
                    path: null,
                    toolName,
                  }).verdict;
              expect
                .soft(
                  answered.decision,
                  `${toolName}, attended ${String(attended)}, read-only ${String(readOnly)}, web ${String(webOn)}, ${kind}`,
                )
                .toBe('deny');
            }
  });

  it('names what it could not read when it asks about a command', () => {
    expect(judge('Bash', { command: 'SUB=add; pnpm $SUB left-pad@1.3.0' })).toEqual({
      decision: 'ask',
      reason: expect.stringContaining('pnpm $SUB left-pad@1.3.0') as string,
      kind: 'unread_hazard',
    });
  });

  // A judged lane may chain plain commands with `&&`; each segment is judged as it is alone.
  it('refuses a && chain as it refuses any segment of it alone, under every judge', () => {
    const refusedAlone = [
      'git commit -m x',
      'git push',
      'sudo ls',
      'rm -rf .git',
      'pnpm add left-pad@1.3.0',
      'pnpm exec drizzle-kit generate',
      'SUB=add; pnpm $SUB x',
    ];
    for (const judgeKind of [JudgeKind.Native, JudgeKind.Tendb]) {
      for (const readOnly of [false, true]) {
        const plain = readOnly ? 'grep -n a README.md' : 'pnpm exec tsc';
        const lone = readOnly ? [...refusedAlone, 'pnpm test'] : refusedAlone;
        for (const command of lone) {
          const extra = { judge: judgeKind, readOnly };
          const alone = judge('Bash', { command }, AREA, extra).decision;
          const where = `${judgeKind}${readOnly ? ', read-only' : ''}: ${command}`;
          expect.soft(alone, where).not.toBe('allow');
          for (const chain of [`${plain} && ${command}`, `${command} && ${plain}`]) {
            expect
              .soft(judge('Bash', { command: chain }, AREA, extra).decision, `${where} in ${chain}`)
              .toBe(alone);
          }
        }
      }
    }
  });

  it("keeps the guard's refusal over an ask", () => {
    expect(
      judge('Write', { file_path: join(repo.path, 'db', 'migrations', '0001.sql'), content: '' })
        .decision,
    ).toBe('deny');
  });

  it("settles a Read of a picture pasted into the session's own task, and refuses another task's", () => {
    const files = (task: string) => join(data.path, 'tasks', task, 'files');
    for (const task of ['tsk_own', 'tsk_other']) {
      mkdirSync(files(task), { recursive: true });
      writeFileSync(join(files(task), 'shot.png'), 'png');
    }
    const read = (task: string) =>
      judgePreToolUse({
        judge: JudgeKind.Rules,
        coveredByAllowRule: false,
        toolName: 'Read',
        toolInput: { file_path: join(files(task), 'shot.png') },
        repoPath: repo.path,
        areas: [{ name: 'repo', globs: ['**'] }],
        hazards: DEFAULT_HAZARDS,
        claims: AREA,
        readOnly: false,
        protectedPaths: protectedPaths({
          dataDir: data.path,
          home: homedir(),
          loginConfigDir: null,
        }),
        ownSession: {
          configDir: join(data.path, 'accounts', 'acc_1', 'claude'),
          providerSessionId: null,
          filesDir: files('tsk_own'),
        },
      });
    expect(read('tsk_own')).toEqual({ decision: 'allow', settled: expect.any(String) as string });
    expect(read('tsk_other').decision).toBe('deny');
  });
});

describe('judgePreToolUse in a pass', () => {
  it("denies a write to a page's file under a held shared area, naming the page", () => {
    const verdict = judgePreToolUse({
      judge: JudgeKind.Rules,
      coveredByAllowRule: false,
      toolName: 'Write',
      toolInput: { file_path: 'src/settings/page.tsx', content: 'x' },
      repoPath: repo.path,
      areas: [
        { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
        { name: 'src', globs: ['src/**'], role: 'shared' },
      ],
      hazards: DEFAULT_HAZARDS,
      claims: [{ kind: ClaimKind.Area, name: 'src' }],
      readOnly: false,
      inPass: { pages: ['settings'], baseBranch: 'main' },
      protectedPaths: protectedPaths({
        dataDir: data.path,
        home: homedir(),
        loginConfigDir: login.path,
      }),
    });
    expect(verdict.decision).toBe('deny');
    if (verdict.decision === 'deny') expect(verdict.reason).toContain('page "settings"');
  });
});

describe("a QA step's app command", () => {
  const START = 'make copy-app';
  it('lets a read-only step run exactly the app command it was given, and nothing else that writes', () => {
    const qa = { readOnly: true, appCommand: START };
    expect(judge('Bash', { command: START }, AREA, qa).decision).toBe('allow');
    expect(judge('Bash', { command: `  ${START}  ` }, AREA, qa).decision).toBe('allow');
    for (const command of [`${START} && rm -rf src`, `${START}; touch x`, 'make other', 'pnpm dev'])
      expect.soft(judge('Bash', { command }, AREA, qa).decision, command).toBe('deny');
    expect(judge('Bash', { command: START }, AREA, { readOnly: true }).decision).toBe('deny');
    expect(judge('Write', { file_path: 'a.ts', content: 'x' }, AREA, qa).decision).toBe('deny');
  });
});
