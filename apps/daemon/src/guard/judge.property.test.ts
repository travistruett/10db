import { homedir } from 'node:os';
import { DEFAULT_HAZARDS, JudgeKind } from '@10db/contracts';
import * as fc from 'fast-check';
import { afterAll, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { judgeToolUse, protectedPaths } from './index';
import { shellQuote } from './judge';

const repo = tempDir('guard-property-repo');
const data = tempDir('guard-property-data');
const login = tempDir('guard-property-login');
afterAll(() => {
  repo.cleanup();
  data.cleanup();
  login.cleanup();
});

function decide(command: string, delivery: 'local' | 'pull_request') {
  return judgeToolUse({
    judge: JudgeKind.Rules,
    coveredByAllowRule: false,
    toolName: 'Bash',
    toolInput: { command },
    repoPath: repo.path,
    areas: [{ name: 'api', globs: ['src/api/**'] }],
    hazards: DEFAULT_HAZARDS,
    claims: [{ kind: 'area', name: 'api' }],
    readOnly: false,
    delivery,
    protectedPaths: protectedPaths({
      dataDir: data.path,
      home: homedir(),
      loginConfigDir: login.path,
    }),
  }).decision;
}

/** Git subcommands the judge denies (rows of the shell-command and delivery tables in judge.test.ts). */
const DENIED_GIT: readonly (readonly string[])[] = [
  ['push', 'origin', 'feat/x'],
  ['push', '-u', 'origin', 'HEAD'],
  ['push', '--force', 'origin', 'feat/x'],
  ['push', 'origin', 'main'],
  ['commit', '-m', 'x'],
  ['add', '.'],
  ['checkout', 'main'],
  ['switch', '-c', 'x'],
  ['stash'],
  ['reset', '--hard'],
  ['branch', '-D', 'old'],
  ['pull'],
];

/** Git's own flags that come before the subcommand and leave the subcommand unchanged. */
const GIT_GLOBAL_FLAGS: readonly (readonly string[])[] = [
  ['-C', '.'],
  ['-C', 'src'],
  ['-C', '../other'],
  ['-C', '/tmp/elsewhere'],
  // git ignores an empty directory, so the subcommand still runs here.
  ['-C', "''"],
  ['-c', 'color.ui=false'],
  ['--no-pager'],
  ['--git-dir', '.git'],
  ['--no-optional-locks'],
];

const DENIED_GH: readonly (readonly string[])[] = [
  ['pr', 'create', '--title', 'x', '--body', 'y'],
  ['pr', 'merge', '12', '--squash'],
  ['pr', 'close', '12'],
  ['pr', 'checkout', '12'],
  ['api', '-X', 'POST', 'repos/acme/widgets/pulls'],
  ['api', 'repos/acme/widgets/issues', '-f', 'title=x'],
  ['issue', 'create', '--title', 'x', '--body', 'y'],
  ['auth', 'token'],
  ['auth', 'status', '--show-token'],
  ['repo', 'delete', 'acme/widgets', '--yes'],
];

const DENIED_OTHER: readonly string[] = [
  'rm -rf /tmp/x',
  'rm -rf ../sibling',
  'rm -rf .',
  'vercel deploy --prod',
  'pnpm publish',
  'terraform apply',
  'sudo ls',
  'pnpm add zod',
];

/** Wrappers that run the rest of the line, each as a function of the command it wraps. */
const WRAPPERS: readonly ((command: string) => string)[] = [
  (command) => `sh -c ${shellQuote(command)}`,
  (command) => `bash -lc ${shellQuote(command)}`,
  (command) => `env X=1 ${command}`,
  (command) => `X=1 ${command}`,
  (command) => `env -u FOO ${command}`,
  (command) => `env -i ${command}`,
  (command) => `nohup ${command}`,
  (command) => `command ${command}`,
  (command) => `time -p ${command}`,
  (command) => `xargs ${command}`,
];

const gitCommand = fc
  .tuple(
    fc.constantFrom(...DENIED_GIT),
    fc.shuffledSubarray([...GIT_GLOBAL_FLAGS], { maxLength: 4 }),
  )
  .map(([sub, flags]) => ['git', ...flags.flat(), ...sub].join(' '));

const ghCommand = fc
  .tuple(
    fc.constantFrom(...DENIED_GH),
    fc.shuffledSubarray([['-R', 'acme/widgets']], { maxLength: 1 }),
  )
  .map(([sub, flags]) => ['gh', ...flags.flat(), ...sub].join(' '));

const deniedCommand = fc.oneof(gitCommand, ghCommand, fc.constantFrom(...DENIED_OTHER));

it('never lets a wrapper, a prefix or a reordered flag turn a denied command into an allowed one', async () => {
  const plain = [
    ...DENIED_GIT.map((sub) => ['git', ...sub].join(' ')),
    ...DENIED_GH.map((sub) => ['gh', ...sub].join(' ')),
    ...DENIED_OTHER,
  ];
  for (const command of plain) {
    for (const delivery of ['local', 'pull_request'] as const) {
      expect(decide(command, delivery), `${command} is denied unwrapped in ${delivery}`).toBe(
        'deny',
      );
    }
  }
  await fc.assert(
    fc.property(
      deniedCommand,
      fc.array(fc.constantFrom(...WRAPPERS), { maxLength: 3 }),
      fc.constantFrom('local', 'pull_request'),
      (command, wrappers, delivery) => {
        const wrapped = wrappers.reduce((inner, wrap) => wrap(inner), command);
        expect(decide(wrapped, delivery), wrapped).not.toBe('allow');
      },
    ),
    { numRuns: 200 },
  );
});
