import { BaseVerdict } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { classifyGateFailure, GateFailureClass, type BaseLineRecord } from './gate-failure-class';
import { gateFailureKeys, keyTestFile } from './gate-failure-keys';

const t1 = 'test:src/a.test.ts\0one';
const t2 = 'test:src/b.test.ts\0two';

function red(commit: string, ...keys: string[]): BaseLineRecord {
  return { commit, verdict: BaseVerdict.Red, keys };
}
function green(commit: string): BaseLineRecord {
  return { commit, verdict: BaseVerdict.Green, keys: [] };
}

interface Row {
  readonly name: string;
  /** The base line's commits, oldest first: a commit holds every one before it. */
  readonly line: readonly string[];
  /** Newest commit first, as the store lists them. */
  readonly records: readonly BaseLineRecord[];
  /** The commits that may have brought a red record's keys, by the record's commit. */
  readonly brought?: Readonly<Record<string, readonly string[]>>;
  readonly keys: readonly string[];
  readonly own?: readonly string[];
  readonly changed?: readonly string[];
  readonly expected:
    | { readonly kind: 'hold'; readonly keys: readonly string[]; readonly record: string }
    | { readonly kind: 'fix_loop'; readonly baseKeys: readonly string[] };
}

const rows: Row[] = [
  {
    name: 'no red record: the fix loop',
    line: ['c1'],
    records: [green('c1')],
    keys: [t1],
    expected: { kind: 'fix_loop', baseKeys: [] },
  },
  {
    name: 'a red record holds the key, then a later record lacks it: the fix loop',
    line: ['c1', 'c2'],
    records: [green('c2'), red('c1', t1)],
    keys: [t1],
    expected: { kind: 'fix_loop', baseKeys: [] },
  },
  {
    name: 'a later red without the key also ends its stretch',
    line: ['c1', 'c2'],
    records: [red('c2', t2), red('c1', t1)],
    keys: [t1],
    expected: { kind: 'fix_loop', baseKeys: [] },
  },
  {
    name: 'a green at the red record’s own commit ends its stretch',
    line: ['c1'],
    records: [green('c1'), red('c1', t1)],
    keys: [t1],
    expected: { kind: 'fix_loop', baseKeys: [] },
  },
  {
    name: 'holds every key, but an own commit may have brought one: the fix loop',
    line: ['c1', 'c2'],
    records: [red('c2', t1)],
    brought: { c2: ['c2', 'own'] },
    own: ['own'],
    keys: [t1],
    expected: { kind: 'fix_loop', baseKeys: [] },
  },
  {
    name: 'holds some keys: the fix loop, with the base’s keys named',
    line: ['c1'],
    records: [red('c1', t1)],
    keys: [t1, t2],
    expected: { kind: 'fix_loop', baseKeys: [t1] },
  },
  {
    name: 'holds every key, nothing of the run’s own, parsed output: a hold',
    line: ['c1', 'c2'],
    records: [green('c1'), red('c2', t1, t2)],
    brought: { c2: ['c2'] },
    keys: [t1, t2],
    own: ['own'],
    expected: { kind: 'hold', keys: [t1, t2], record: 'c2' },
  },
  {
    name: 'holds every key, opaque output: a hold, the exit code matching like any key',
    line: ['c1'],
    records: [red('c1', 'exit:1')],
    keys: ['exit:1'],
    expected: { kind: 'hold', keys: ['exit:1'], record: 'c1' },
  },
  {
    name: 'holds every key, but the run touched a key’s test file: the fix loop',
    line: ['c1'],
    records: [red('c1', t1)],
    keys: [t1],
    changed: ['pkg/src/a.test.ts'],
    expected: { kind: 'fix_loop', baseKeys: [t1] },
  },
  {
    name: 'the §4 example, task D: lane A’s red at a1 is not D’s own, so D is held',
    line: ['g0', 'a1', 'd1'],
    records: [red('a1', t1), green('g0')],
    brought: { a1: ['a1'] },
    own: ['d1'],
    keys: [t1],
    expected: { kind: 'hold', keys: [t1], record: 'a1' },
  },
  {
    name: 'the §4 example, lane A: a1 is its own, so it takes the fix loop at every later gate',
    line: ['g0', 'a1', 'a2'],
    records: [red('a1', t1), green('g0')],
    brought: { a1: ['a1'] },
    own: ['a1', 'a2'],
    keys: [t1],
    expected: { kind: 'fix_loop', baseKeys: [] },
  },
];

describe('classifyGateFailure', () => {
  it.each(rows)('$name', (row) => {
    const at = (commit: string) => row.line.indexOf(commit);
    const verdict = classifyGateFailure({
      keys: row.keys,
      records: row.records,
      mayHaveBrought: (record) => new Set(row.brought?.[record.commit] ?? [record.commit]),
      holds: (tip, ancestor) => at(tip) >= at(ancestor),
      ownCommits: new Set(row.own ?? []),
      changedFiles: row.changed ?? [],
    });
    if (row.expected.kind === GateFailureClass.Hold) {
      expect(verdict).toMatchObject({
        kind: 'hold',
        keys: row.expected.keys,
        record: { commit: row.expected.record },
      });
    } else {
      expect(verdict).toEqual({ kind: 'fix_loop', baseKeys: row.expected.baseKeys });
    }
  });
});

describe('gateFailureKeys', () => {
  const step = (name: string, tests: { file: string; name: string | null }[] = []) => ({
    name,
    command: null,
    logPath: null,
    log: null,
    tests,
  });

  it('keys each parsed test, a failed step that names none, and sorts and dedupes', () => {
    expect(
      gateFailureKeys(
        [
          step('test', [
            { file: 'src/b.test.ts', name: 'two' },
            { file: 'src/a.test.ts', name: 'one' },
            { file: 'src/a.test.ts', name: 'one' },
          ]),
          step('typecheck'),
        ],
        1,
      ),
    ).toEqual(['step:typecheck', t1, t2]);
  });

  it('keys a gate whose output named no step by its exit code', () => {
    expect(gateFailureKeys([], 2)).toEqual(['exit:2']);
  });

  it('reads a test key’s file, and none from the others', () => {
    expect(keyTestFile(t1)).toBe('src/a.test.ts');
    expect(keyTestFile('step:test')).toBeNull();
    expect(keyTestFile('exit:1')).toBeNull();
  });
});
