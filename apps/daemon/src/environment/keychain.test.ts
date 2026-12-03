import type { ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { AccountKind } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  accountItemLabel,
  execFileAsync,
  KeychainError,
  KeychainLabel,
  KeychainService,
  keychainWith,
  secretFingerprint,
  slackBotLabel,
  unavailableKeychain,
} from './index';
import { leftoverLabel } from './keychain-labels';
import { parseKeychainDump } from './keychain';
import { planKeychainTidy } from './keychain-tidy-plan';

const LABEL = '10db: test item';

interface Call {
  args: readonly string[];
  input: unknown;
}

/** A Keychain double at the `security` boundary: `-i` writes go to `items`, reads come from it. */
function securityDouble(opts: { mangle?: (s: string) => string } = {}) {
  const items = new Map<string, string>();
  const calls: Call[] = [];
  const exec = (
    _cmd: string,
    args: readonly string[],
    options: ExecFileSyncOptionsWithStringEncoding,
  ): string => {
    calls.push({ args, input: options.input });
    if (args[0] === '-i') {
      const line = typeof options.input === 'string' ? options.input : '';
      const match = /-a "([^"]+)" -w "([^"]*)"/.exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined)
        items.set(match[1], opts.mangle ? opts.mangle(match[2]) : match[2]);
      return '';
    }
    const account = args[args.indexOf('-a') + 1] ?? '';
    if (args[0] === 'delete-generic-password') {
      if (!items.delete(account)) throw Object.assign(new Error('not found'), { status: 44 });
      return '';
    }
    const value = items.get(account);
    if (value === undefined) throw Object.assign(new Error('not found'), { status: 44 });
    return `${value}\n`;
  };
  return { exec, items, calls };
}

describe('keychainWith', () => {
  it('writes through security -i on standard input, never on the command line, and reads it back', () => {
    const security = securityDouble();
    const keychain = keychainWith(security.exec);
    keychain.write('account:acc_1', 'sk-ant-SECRET-1234', "10db: Claude account (Ann's Mac)");
    expect(keychain.read('account:acc_1')).toBe('sk-ant-SECRET-1234');
    const write = security.calls[0];
    expect(write?.args).toEqual(['-i']);
    expect(String(write?.input)).toBe(
      'add-generic-password -U -s 10db-dev -l "10db: Claude account (Ann\'s Mac)" ' +
        '-j "Managed by 10db; remove it in 10db Settings." ' +
        '-a "account:acc_1" -w "sk-ant-SECRET-1234"\n',
    );
    for (const call of security.calls) expect(call.args.join(' ')).not.toContain('SECRET');
  });

  it('refuses a secret security -i would split or unquote, before running anything', () => {
    const security = securityDouble();
    const keychain = keychainWith(security.exec);
    for (const bad of ['has space', 'quote"d', 'back\\slash', 'new\nline'])
      expect(() => {
        keychain.write('account:acc_1', bad, LABEL);
      }).toThrow(KeychainError);
    expect(security.calls).toEqual([]);
  });

  it('refuses an account name or a label that would inject arguments into the security line', () => {
    const security = securityDouble();
    const keychain = keychainWith(security.exec);
    for (const bad of ['acc" -w "x', 'a b', 'a\nb', ''])
      expect(() => {
        keychain.write(bad, 'sk-ant-SECRET-1234', LABEL);
      }).toThrow(KeychainError);
    for (const bad of ['10db" -w "x', 'back\\slash', 'new\nline', '', 'x'.repeat(129)]) {
      const write = () => {
        keychain.write('account:acc_1', 'sk-ant-SECRET-1234', bad);
      };
      expect(write).toThrow(KeychainError);
      expect(write).not.toThrow(/SECRET/);
    }
    expect(security.calls).toEqual([]);
  });

  it('fails a write the Keychain did not store as given, naming no value', () => {
    const keychain = keychainWith(securityDouble({ mangle: (s) => s.slice(1) }).exec);
    const write = () => {
      keychain.write('account:acc_1', 'sk-ant-SECRET-1234', LABEL);
    };
    expect(write).toThrow(KeychainError);
    expect(write).not.toThrow(/SECRET/);
  });

  it('removes an item, and removing a missing one is not an error', () => {
    const security = securityDouble();
    const keychain = keychainWith(security.exec);
    keychain.write('openrouter-api-key', 'fake-router-key-SECRET-1234', LABEL);
    keychain.remove('openrouter-api-key');
    expect(keychain.read('openrouter-api-key')).toBeNull();
    expect(() => {
      keychain.remove('openrouter-api-key');
    }).not.toThrow();
    const removal = security.calls.find((c) => c.args[0] === 'delete-generic-password');
    expect(removal?.args).toEqual([
      'delete-generic-password',
      '-s',
      '10db-dev',
      '-a',
      'openrouter-api-key',
    ]);
  });

  it('refuses to remove an account name security would misread, before running anything', () => {
    const security = securityDouble();
    const keychain = keychainWith(security.exec);
    expect(() => {
      keychain.remove('a b');
    }).toThrow(KeychainError);
    expect(security.calls).toEqual([]);
  });

  it.each([
    ['user denied (status 51)', { status: 51 }, /status 51/],
    ['a timeout', { code: 'ETIMEDOUT', status: null, signal: 'SIGTERM' }, /timed out/],
  ])('throws a KeychainError when removing fails: %s', (_name, props, message) => {
    const keychain = keychainWith(() => {
      throw Object.assign(new Error('Command failed: security ... fake-LEAK'), props);
    });
    const remove = () => {
      keychain.remove('openrouter-api-key');
    };
    expect(remove).toThrow(KeychainError);
    expect(remove).toThrow(message);
    expect(remove).not.toThrow(/LEAK/);
  });

  it('reads nothing for a missing or empty item', () => {
    const security = securityDouble();
    security.items.set('account:empty', '');
    const keychain = keychainWith(security.exec);
    expect(keychain.read('account:none')).toBeNull();
    expect(keychain.read('account:empty')).toBeNull();
  });

  it.each([
    ['user denied (status 51)', { status: 51 }, /status 51/],
    ['a locked Keychain (status 36)', { status: 36 }, /status 36/],
    ['a timeout', { code: 'ETIMEDOUT', status: null, signal: 'SIGTERM' }, /timed out/],
    ['security missing', { code: 'ENOENT' }, /ENOENT/],
  ])('throws a KeychainError for %s, naming no output', (_name, props, message) => {
    const keychain = keychainWith(() => {
      throw Object.assign(new Error('Command failed: security ... sk-ant-LEAK'), props);
    });
    const read = () => keychain.read('account:acc_1');
    expect(read).toThrow(KeychainError);
    expect(read).toThrow(message);
    expect(read).not.toThrow(/LEAK/);
  });

  describe('readAsync', () => {
    /** A Keychain whose only working exec is the async one: a sync read would fail the test. */
    function asyncOnly(
      run: (args: readonly string[]) => Promise<string>,
      calls: (readonly string[])[] = [],
    ) {
      return keychainWith(
        () => {
          throw new Error('the synchronous exec must not run');
        },
        (_command, args) => {
          calls.push(args);
          return run(args);
        },
      );
    }

    it('reads through the async exec, never the sync one, and trims the value', async () => {
      const calls: (readonly string[])[] = [];
      const keychain = asyncOnly(() => Promise.resolve('sk-or-SECRET\n'), calls);
      expect(await keychain.readAsync('openrouter-api-key')).toBe('sk-or-SECRET');
      expect(calls[0]).toEqual([
        'find-generic-password',
        '-s',
        '10db-dev',
        '-a',
        'openrouter-api-key',
        '-w',
      ]);
    });

    it('reads nothing for a missing or empty item', async () => {
      expect(
        await asyncOnly(() =>
          Promise.reject(Object.assign(new Error('nf'), { status: 44 })),
        ).readAsync('x'),
      ).toBeNull();
      expect(await asyncOnly(() => Promise.resolve('\n')).readAsync('x')).toBeNull();
    });

    it.each([
      ['user denied (status 51)', { status: 51 }, /status 51/],
      ['a timeout', { code: 'ETIMEDOUT', status: null, signal: 'SIGTERM' }, /timed out/],
    ])('rejects with a KeychainError for %s, naming no output', async (_name, props, message) => {
      const keychain = asyncOnly(() =>
        Promise.reject(Object.assign(new Error('Command failed: sk-ant-LEAK'), props)),
      );
      const failure = await keychain.readAsync('x').then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(KeychainError);
      expect((failure as Error).message).toMatch(message);
      expect((failure as Error).message).not.toMatch(/LEAK/);
    });

    it('reads nothing from an unavailable Keychain', async () => {
      expect(await unavailableKeychain.readAsync('anything')).toBeNull();
    });
  });

  describe('execFileAsync', () => {
    it('answers what the program printed', async () => {
      expect(await execFileAsync('/bin/echo', ['hi'], { encoding: 'utf8', timeout: 5_000 })).toBe(
        'hi\n',
      );
    });
    it('reports the exit status as `status`, as the synchronous exec does', async () => {
      const failure = await execFileAsync('/bin/sh', ['-c', 'exit 44'], {
        encoding: 'utf8',
        timeout: 5_000,
      }).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toMatchObject({ status: 44 });
    });
    it('reports a timeout as ETIMEDOUT', async () => {
      const failure = await execFileAsync('/bin/sleep', ['30'], {
        encoding: 'utf8',
        timeout: 50,
      }).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toMatchObject({ code: 'ETIMEDOUT' });
    });
  });

  it('has an unavailable Keychain that reads nothing and refuses writes', () => {
    expect(unavailableKeychain.read('anything')).toBeNull();
    expect(() => {
      unavailableKeychain.write('account:acc_1', 'sk-ant-SECRET-1234', LABEL);
    }).toThrow(KeychainError);
    expect(() => {
      unavailableKeychain.remove('account:acc_1');
    }).toThrow(KeychainError);
  });

  it('fingerprints a secret without exposing it', () => {
    const print = secretFingerprint('sk-ant-SECRET-1234');
    expect(print).toMatch(/^sha256:[0-9a-f]{16}$/);
    expect(secretFingerprint('sk-ant-SECRET-1234')).toBe(print);
    expect(secretFingerprint('sk-ant-SECRET-1235')).not.toBe(print);
  });
});

describe('parseKeychainDump', () => {
  // `security dump-keychain` without -d: attributes only, never a secret. A label security cannot print as
  // text comes as hex with an escaped copy after it.
  const DUMP = [
    'keychain: "/Users/b/Library/Keychains/login.keychain-db"',
    'version: 512',
    'class: "genp"',
    'attributes:',
    '    0x00000007 <blob>="old label"',
    '    0x00000008 <blob>=<NULL>',
    '    "acct"<blob>="account:acc_live"',
    '    "icmt"<blob>=<NULL>',
    '    "svce"<blob>="10db-dev"',
    'keychain: "/Users/b/Library/Keychains/login.keychain-db"',
    'version: 512',
    'class: "genp"',
    'attributes:',
    '    0x00000007 <blob>=0x3130646220C3A9  "10db \\303\\251"',
    '    "acct"<blob>="slack-bot:T1"',
    '    "svce"<blob>="10db-dev"',
    'keychain: "/Users/b/Library/Keychains/login.keychain-db"',
    'class: "genp"',
    'attributes:',
    '    0x00000007 <blob>="the installed app\'s"',
    '    "acct"<blob>="account:acc_other"',
    '    "svce"<blob>="10db"',
    'keychain: "/Users/b/Library/Keychains/login.keychain-db"',
    'class: "inet"',
    'attributes:',
    '    "acct"<blob>="account:acc_inet"',
    '    "svce"<blob>="10db-dev"',
    'keychain: "/Users/b/Library/Keychains/login.keychain-db"',
    'class: "genp"',
    'attributes:',
    '    "acct"<blob>="not an account"',
    '    "svce"<blob>="10db-dev"',
    'keychain: "/Users/b/Library/Keychains/login.keychain-db"',
    'class: "genp"',
    'attributes:',
    '    0x00000007 <blob>=<NULL>',
    '    "acct"<blob>="review-door-key"',
    '    "svce"<blob>="10db-dev"',
    '',
  ].join('\n');

  it('lists the generic items of one service with their labels, and skips anything else', () => {
    expect(parseKeychainDump(DUMP, KeychainService.Dev)).toEqual([
      { account: 'account:acc_live', label: 'old label' },
      { account: 'slack-bot:T1', label: '10db é' },
      { account: 'review-door-key', label: null },
    ]);
  });
});

describe('planKeychainTidy', () => {
  const live = { item: 'account:acc_live', kind: AccountKind.AnthropicApiKey, name: 'Work' };
  const same = { item: 'account:acc_same', kind: AccountKind.Bedrock, name: 'Same' };
  const accounts = [
    { ...live, archived: false },
    { item: 'account:acc_old', kind: AccountKind.ClaudeSubscription, name: 'Old', archived: true },
    { ...same, archived: false },
  ];
  const workspaces = [{ teamId: 'T1', teamName: 'Acme' }];
  const items = [
    { account: 'account:acc_live', label: 'old label' },
    { account: 'account:acc_same', label: accountItemLabel(same.kind, same.name) },
    { account: 'account:acc_old', label: null },
    { account: 'account:acc_gone', label: leftoverLabel('account:acc_gone') },
    { account: 'slack-bot:T1', label: null },
    { account: 'slack-bot:T9', label: 'x' },
    { account: 'artificial-analysis-api-key', label: null },
    { account: 'openrouter-api-key', label: null },
    { account: 'slack-bot', label: null },
  ];

  it('relabels what differs, names leftovers, and leaves unknown names alone', () => {
    expect(planKeychainTidy(items, { accounts, workspaces })).toEqual({
      relabel: [
        { account: 'account:acc_live', label: accountItemLabel(live.kind, live.name) },
        { account: 'account:acc_old', label: leftoverLabel('account:acc_old') },
        { account: 'slack-bot:T1', label: slackBotLabel('Acme') },
        { account: 'slack-bot:T9', label: leftoverLabel('slack-bot:T9') },
        { account: 'artificial-analysis-api-key', label: KeychainLabel.ArtificialAnalysisKey },
      ],
      leftovers: [
        { account: 'account:acc_old', label: leftoverLabel('account:acc_old') },
        { account: 'account:acc_gone', label: leftoverLabel('account:acc_gone') },
        { account: 'slack-bot:T9', label: leftoverLabel('slack-bot:T9') },
      ],
    });
  });

  it('with Slack off, neither relabels a Slack item nor calls one a leftover', () => {
    const plan = planKeychainTidy(items, { accounts, workspaces: null });
    const touched = [...plan.relabel, ...plan.leftovers].map((i) => i.account);
    expect(touched.filter((account) => account.startsWith('slack-bot'))).toEqual([]);
    expect(plan.leftovers.map((i) => i.account)).toEqual(['account:acc_old', 'account:acc_gone']);
  });
});
