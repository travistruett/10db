import { mintId, type PermissionRuleDto } from '@10db/contracts';
import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { commandPrefix, matchPermissionRule } from './rules';

const rule = (toolName: string, pattern: string | null): PermissionRuleDto => ({
  id: mintId('PermissionRule'),
  projectId: mintId('Project'),
  workstreamId: null,
  toolName,
  pattern,
  sourceInboxId: null,
  foundIn: null,
  source: null,
  createdAt: '2026-10-13T12:00:00.000Z',
});

const NETWORK_TOOL = 'SandboxNetworkAccess';
const allowsHost = (host: string, pattern: string): boolean =>
  matchPermissionRule({ toolName: NETWORK_TOOL, input: { host } }, [
    rule(NETWORK_TOOL, pattern),
  ]) !== undefined;

/** A DNS label that starts with a letter, so no host built from it reads as an IP address. */
const label = fc.stringMatching(/^[a-z][a-z0-9-]{0,7}$/);
const hostName = fc.array(label, { minLength: 1, maxLength: 4 }).map((labels) => labels.join('.'));

it('lets a host match itself, and a wildcard only match names below it across a dot', async () => {
  await fc.assert(
    fc.property(hostName, label, (host, other) => {
      expect(allowsHost(host, host), `${host} matches itself`).toBe(true);
      expect(allowsHost(host.toUpperCase(), host), `${host} matches in upper case`).toBe(true);
      expect(allowsHost(`${other}.${host}`, host), `${host} is not a wildcard`).toBe(false);

      const wildcard = `*.${host}`;
      expect(allowsHost(`${other}.${host}`, wildcard), `${wildcard} covers a subdomain`).toBe(true);
      expect(allowsHost(host, wildcard), `${wildcard} leaves out ${host} itself`).toBe(false);
      expect(allowsHost(`${other}${host}`, wildcard), `${wildcard} needs the dot`).toBe(false);
    }),
    { numRuns: 200 },
  );
});

const PROGRAMS = [
  'git',
  'pnpm',
  'npm',
  'docker',
  'cargo',
  'make',
  'ls',
  'gh',
  'node',
  'env',
  'time',
];
const COMMAND_WORDS = [
  'status',
  'compose',
  'run',
  'exec',
  'test',
  'log',
  'x=1',
  '-C',
  '-la',
  'src',
];
const plainWord = fc.stringMatching(/^[A-Za-z0-9._/-][A-Za-z0-9._/:@%+=,-]{0,7}$/);

it('keeps matching the rule a command stored when plain arguments are appended to it', async () => {
  await fc.assert(
    fc.property(
      fc.constantFrom(...PROGRAMS),
      fc.array(fc.oneof(fc.constantFrom(...COMMAND_WORDS), plainWord), { maxLength: 3 }),
      fc.array(plainWord, { minLength: 1, maxLength: 3 }),
      (program, words, extra) => {
        const command = [program, ...words].join(' ');
        const prefix = commandPrefix(command);
        fc.pre(prefix !== null);
        const rules = [rule('Bash', prefix)];
        const covers = (text: string): boolean =>
          matchPermissionRule({ toolName: 'Bash', input: { command: text } }, rules) !== undefined;
        // The rule is the command's prefix without its wrappers, so it covers that form with any
        // arguments. A leading assignment is never covered, with arguments or without.
        const longer = [command, ...extra].join(' ');
        expect(covers(longer), `${prefix} and ${command}: ${longer}`).toBe(covers(command));
        const bare = [prefix, ...extra].join(' ');
        expect(covers(bare), `${prefix} covers ${bare}`).toBe(true);
      },
    ),
    {
      numRuns: 300,
      // Programs whose file name reads as a flag once its path is dropped.
      examples: [
        ['time', ['A/-', 'exec', 'a'], ['a']],
        ['env', ['A/-C', 'git', 'log'], ['a']],
      ],
    },
  );
});
