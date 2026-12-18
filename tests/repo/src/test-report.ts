import { z } from 'zod';

/** Starts the pull request comment, so a later run finds and updates that one comment. */
export const COMMENT_MARKER = '<!-- 10db:test-report -->';

const MAX_ROWS = 10;
const GENERATED_PREFIXES = [
  'packages/contracts/generated/',
  'packages/db/drizzle/',
  'apps/daemon/src/sessions/codex-generated/',
];
const TEST_PATH = /\.(test|spec)\.[cm]?tsx?$|(^|\/)(test|tests|e2e)\//;
const CODE_PATH = /\.([cm]?[jt]sx?|rs|sh|css)$/;
/** The fixture the pass tests share, and the folder of the test files whose split it moves. */
const PASS_PATHS = {
  fixture: 'apps/daemon/test/pass-world.ts',
  tests: 'apps/daemon/src/pass/',
} as const;
const NO_NUMBER = '—';

/**
 * The parts of a test that only arrange it: building the world and its repository, opening the pass
 * and cutting its copy, making and keeping the turns the test starts from, and teardown.
 */
export const SetupPhase = {
  World: 'world',
  Open: 'open',
  Turns: 'turns',
  Close: 'close',
} as const;
export type SetupPhase = (typeof SetupPhase)[keyof typeof SetupPhase];

const secondsSpent = z.number().nonnegative();

/** A file's summed test seconds, hooks included, and how many of them each setup phase took. */
const SetupSeconds = z.object({
  testSeconds: secondsSpent,
  [SetupPhase.World]: secondsSpent,
  [SetupPhase.Open]: secondsSpent,
  [SetupPhase.Turns]: secondsSpent,
  [SetupPhase.Close]: secondsSpent,
});
export type SetupSeconds = z.infer<typeof SetupSeconds>;

/** What one test shard ran. Read back from a CI artifact, so it is parsed. */
export const ShardTimings = z.object({
  shard: z.object({ index: z.number().int().positive(), count: z.number().int().positive() }),
  files: z.array(
    z.object({
      file: z.string(),
      tests: z.number().int().nonnegative(),
      seconds: z.number().nonnegative(),
      /** Only for a file whose tests mark their setup. */
      setup: SetupSeconds.optional(),
    }),
  ),
});
export type ShardTimings = z.infer<typeof ShardTimings>;

/** One file of the pull request's diff against its base. */
export interface DiffEntry {
  readonly path: string;
  readonly added: number;
  /** The path it was renamed from. */
  readonly oldPath?: string;
}

export type PathKind = 'test' | 'code' | 'other';

interface FileChange {
  readonly file: string;
  readonly tests: number;
  readonly seconds: number;
}

/** Why the report has no comparison: no timings from `main`, or too few shards reported. */
type Missing = 'baseline' | { readonly reported: number; readonly expected: number | null } | null;

export interface Report {
  readonly tests: { readonly added: number } | null;
  readonly seconds: { readonly added: number } | null;
  readonly rows: readonly FileChange[];
  readonly lines: { readonly test: number; readonly code: number };
  readonly missing: Missing;
  /** Touched test files left out, because `main` changed them after the baseline. */
  readonly stale: number;
}

/** Whether a line added to `path` counts as test, as code, or as neither. */
export function classifyPath(path: string): PathKind {
  if (GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix))) return 'other';
  if (!CODE_PATH.test(path)) return 'other';
  return TEST_PATH.test(path) ? 'test' : 'code';
}

/**
 * Parses `git diff -z --numstat -M`. A file is `added<TAB>deleted<TAB>path<NUL>`; a rename leaves
 * the path empty and follows it with the old and new paths. A binary file gives `-` for its counts.
 */
export function parseNumstat(output: string): DiffEntry[] {
  const fields = output.split('\0');
  const entries: DiffEntry[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const [added = '', , path = ''] = (fields[index] ?? '').split('\t');
    if (added === '') continue;
    const count = added === '-' ? 0 : Number(added);
    if (path !== '') {
      entries.push({ path, added: count });
      continue;
    }
    const oldPath = fields[index + 1] ?? '';
    const newPath = fields[index + 2] ?? '';
    index += 2;
    entries.push({ path: newPath, added: count, oldPath });
  }
  return entries;
}

interface FileTotals {
  readonly tests: number;
  readonly seconds: number;
  readonly setup: SetupSeconds | undefined;
}

function sumSetup(
  a: SetupSeconds | undefined,
  b: SetupSeconds | undefined,
): SetupSeconds | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  return {
    testSeconds: a.testSeconds + b.testSeconds,
    world: a.world + b.world,
    open: a.open + b.open,
    turns: a.turns + b.turns,
    close: a.close + b.close,
  };
}

function sumTotals(a: FileTotals, b: FileTotals): FileTotals {
  return {
    tests: a.tests + b.tests,
    seconds: a.seconds + b.seconds,
    setup: sumSetup(a.setup, b.setup),
  };
}

const NOTHING_RUN: FileTotals = { tests: 0, seconds: 0, setup: undefined };

function byFile(shards: readonly ShardTimings[]): Map<string, FileTotals> {
  const files = new Map<string, FileTotals>();
  for (const { file, tests, seconds, setup } of shards.flatMap((shard) => shard.files)) {
    const seen = files.get(file) ?? NOTHING_RUN;
    files.set(file, sumTotals(seen, { tests, seconds, setup }));
  }
  return files;
}

/** Sums of seconds pick up binary rounding that would otherwise reach the comment. */
const rounded = (seconds: number): number => Math.round(seconds * 1000) / 1000;

function missingFrom(
  current: readonly ShardTimings[],
  baseline: readonly ShardTimings[] | null,
): Missing {
  const expected = current[0]?.shard.count ?? null;
  if (expected === null || new Set(current.map(({ shard }) => shard.index)).size < expected) {
    return { reported: current.length, expected };
  }
  return baseline === null ? 'baseline' : null;
}

/**
 * Compares a pull request with `baseline`, the timings of an earlier commit on `main`. Tests and
 * seconds cover only the test files the pull request touched, because the whole suite's seconds
 * move by more between two runs of the same code than one pull request adds. `movedOnMain` lists
 * what changed between the baseline and the base: comparing those files would charge the pull
 * request for what merged since, so they are left out.
 */
export function buildReport(input: {
  readonly current: readonly ShardTimings[];
  readonly baseline: readonly ShardTimings[] | null;
  readonly diff: readonly DiffEntry[];
  readonly movedOnMain?: readonly string[];
}): Report {
  const { current, baseline, diff, movedOnMain = [] } = input;
  const lines = { test: 0, code: 0 };
  for (const { path, added } of diff) {
    const kind = classifyPath(path);
    if (kind !== 'other') lines[kind] += added;
  }
  const missing = missingFrom(current, baseline);
  if (missing !== null || baseline === null) {
    return { tests: null, seconds: null, rows: [], lines, missing, stale: 0 };
  }
  const now = byFile(current);
  const before = byFile(baseline);
  const moved = new Set(movedOnMain);
  let stale = 0;
  const rows = diff.flatMap(({ path, oldPath }) => {
    const after = now.get(path);
    const earlier = before.get(oldPath ?? path);
    if (after === undefined && earlier === undefined) return [];
    if (moved.has(path) || moved.has(oldPath ?? path)) {
      stale += 1;
      return [];
    }
    const tests = (after?.tests ?? 0) - (earlier?.tests ?? 0);
    const seconds = rounded((after?.seconds ?? 0) - (earlier?.seconds ?? 0));
    return tests === 0 && seconds === 0 ? [] : [{ file: path, tests, seconds }];
  });
  rows.sort((a, b) => Math.abs(b.seconds) - Math.abs(a.seconds) || (a.file < b.file ? -1 : 1));
  return {
    tests: { added: rows.reduce((sum, row) => sum + row.tests, 0) },
    seconds: { added: rounded(rows.reduce((sum, row) => sum + row.seconds, 0)) },
    rows,
    lines,
    missing,
    stale,
  };
}

const signed = (value: number, text: string): string => (value > 0 ? `+${text}` : text);
const signedSeconds = (seconds: number): string => signed(seconds, `${seconds.toFixed(1)} s`);
const codeSpan = (file: string): string =>
  `\`${file.replaceAll('`', "'").replaceAll('|', '/').replaceAll('\n', ' ')}\``;

function ratio({ test, code }: Report['lines']): string {
  if (test === 0 && code === 0) return 'none';
  if (code === 0) return `${String(test)} test, 0 code`;
  return `${(test / code).toFixed(2)} (${String(test)} test, ${String(code)} code)`;
}

function why(missing: Missing): string | null {
  if (missing === null) return null;
  if (missing === 'baseline') return 'No usable timings from `main`, so nothing is compared.';
  if (missing.expected === null) return 'No test shard reported, so nothing is compared.';
  return `Only ${String(missing.reported)} of ${String(missing.expected)} test shards reported, so nothing is compared.`;
}

function setupCells(setup: SetupSeconds | undefined): string[] {
  if (setup === undefined) return Array.from({ length: 7 }, () => NO_NUMBER);
  const { testSeconds, world, open, turns, close } = setup;
  const arranging = world + open + turns + close;
  const share = testSeconds === 0 ? NO_NUMBER : `${((arranging / testSeconds) * 100).toFixed(0)}%`;
  const behaviour = testSeconds - arranging;
  return [
    ...[testSeconds, world, open, turns, close, behaviour].map((value) => value.toFixed(1)),
    share,
  ];
}

function splitRow(name: string, now: FileTotals | undefined, before: FileTotals | undefined) {
  const tests = (totals: FileTotals | undefined) =>
    totals === undefined ? NO_NUMBER : String(totals.tests);
  const seconds = (totals: FileTotals | undefined) =>
    totals === undefined ? NO_NUMBER : totals.seconds.toFixed(1);
  const cells = [
    name,
    `${tests(before)} → ${tests(now)}`,
    `${seconds(before)} → ${seconds(now)}`,
    ...setupCells(now?.setup),
  ];
  return `| ${cells.join(' | ')} |`;
}

/**
 * Every pass test file's tests and seconds beside `main`'s, with how much of its test time went on
 * setup. Empty unless the pull request changes the fixture those files share.
 */
export function renderSetupSplit(
  current: readonly ShardTimings[],
  baseline: readonly ShardTimings[] | null,
  diff: readonly DiffEntry[],
): string {
  const touched = diff.some(
    ({ path, oldPath }) => path === PASS_PATHS.fixture || oldPath === PASS_PATHS.fixture,
  );
  if (!touched) return '';
  const heading = ['', '### Pass tests: setup against behaviour', ''];
  const incomplete = missingFrom(current, []);
  if (incomplete !== null) return [...heading, why(incomplete), ''].join('\n');
  const passFiles = (shards: readonly ShardTimings[]) =>
    new Map([...byFile(shards)].filter(([file]) => file.startsWith(PASS_PATHS.tests)));
  const now = passFiles(current);
  const before = passFiles(baseline ?? []);
  const files = [...new Set([...now.keys(), ...before.keys()])].sort(
    (a, b) => (now.get(b)?.seconds ?? 0) - (now.get(a)?.seconds ?? 0) || (a < b ? -1 : 1),
  );
  const total = (of: Map<string, FileTotals>) => [...of.values()].reduce(sumTotals, NOTHING_RUN);
  return [
    ...heading,
    '| File | Tests, `main` → PR | Seconds, `main` → PR | In tests | World | Open | Turns | Close | Behaviour | Setup share |',
    `| --- |${' ---: |'.repeat(9)}`,
    ...files.map((file) =>
      splitRow(codeSpan(file.slice(PASS_PATHS.tests.length)), now.get(file), before.get(file)),
    ),
    splitRow('**Total**', total(now), baseline === null ? undefined : total(before)),
    '',
    "Seconds are a file's whole cost on its shard; the columns after them split this pull request's summed test time, hooks included. " +
      'World builds the repository and its files, open cuts the pass copy, turns makes the turns a test starts from. ' +
      'A turn written out inside a test counts as behaviour, and a world built in `beforeAll` is outside the split.',
    '',
  ].join('\n');
}

const PlaywrightResult = z.object({
  duration: z.number().nonnegative(),
  error: z.object({ message: z.string().optional() }).optional(),
});

const PlaywrightSpec = z.object({
  file: z.string(),
  title: z.string(),
  tests: z.array(
    z.object({
      /** `flaky` is a test whose first attempt failed and a later one passed. */
      status: z.string().optional(),
      results: z.array(PlaywrightResult),
    }),
  ),
});

interface PlaywrightSuite {
  readonly specs?: readonly z.infer<typeof PlaywrightSpec>[] | undefined;
  readonly suites?: readonly PlaywrightSuite[] | undefined;
}

const PlaywrightSuite: z.ZodType<PlaywrightSuite> = z.lazy(() =>
  z.object({
    specs: z.array(PlaywrightSpec).optional(),
    suites: z.array(PlaywrightSuite).optional(),
  }),
);

/** The part of Playwright's json report that holds the time: files, their describes, their specs. */
const PlaywrightReport = z.object({ suites: z.array(PlaywrightSuite) });

function specMilliseconds(suites: readonly PlaywrightSuite[], into: Map<string, number>): void {
  for (const { specs = [], suites: inner = [] } of suites) {
    for (const { file, tests } of specs) {
      const spent = tests
        .flatMap(({ results }) => results)
        .reduce((sum, { duration }) => sum + duration, 0);
      into.set(file, (into.get(file) ?? 0) + spent);
    }
    specMilliseconds(inner, into);
  }
}

/**
 * Each spec file's seconds in one Playwright json report: every attempt of every test in it, a retry
 * included, because that time was spent on the runner too.
 */
export function parseSpecSeconds(json: unknown): Map<string, number> {
  const milliseconds = new Map<string, number>();
  specMilliseconds(PlaywrightReport.parse(json).suites, milliseconds);
  return new Map([...milliseconds].map(([file, spent]) => [file, rounded(spent / 1000)]));
}

/** A test that failed and then passed on its retry. */
export interface RetriedTest {
  readonly file: string;
  readonly title: string;
  /** The first line of the first attempt's error, or null when the report holds none. */
  readonly error: string | null;
}

// Playwright colours its error text for a terminal.
// eslint-disable-next-line no-control-regex -- the escape character is what is stripped
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g;

function retriedTests(suites: readonly PlaywrightSuite[], into: RetriedTest[]): void {
  for (const { specs = [], suites: inner = [] } of suites) {
    for (const { file, title, tests } of specs) {
      for (const { status, results } of tests) {
        if (status !== 'flaky') continue;
        const message = results.find(({ error }) => error !== undefined)?.error?.message;
        const first = message?.replace(ANSI_ESCAPE, '').split('\n')[0]?.trim();
        into.push({ file, title, error: first === undefined || first === '' ? null : first });
      }
    }
    retriedTests(inner, into);
  }
}

/** Every test in one Playwright json report that failed and then passed on a retry. */
export function parseRetriedTests(json: unknown): RetriedTest[] {
  const found: RetriedTest[] = [];
  retriedTests(PlaywrightReport.parse(json).suites, found);
  return found;
}

/**
 * The tests that passed only on a retry, with their spec file and the first line of their first
 * error; it says so when there are none. A retry keeps the pull request moving, and each test
 * listed is still fixed at its cause.
 */
export function renderRetriedTests(retried: readonly RetriedTest[]): string {
  const sorted = [...retried].sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : a.title < b.title ? -1 : 1,
  );
  return [
    '',
    '### Passed only on retry',
    '',
    ...(sorted.length === 0
      ? ['None.']
      : sorted.map(
          ({ file, title, error }) =>
            `- ${codeSpan(file)} › ${title.replaceAll('\n', ' ')}: ${error === null ? 'no error text in the report' : codeSpan(error)}`,
        )),
    '',
    'CI retries a failed e2e test once. A test listed here is still fixed at its cause. This blocks nothing.',
    '',
  ].join('\n');
}

/** The seconds of several reports, one per shard, added up by file. */
export function mergeSpecSeconds(reports: readonly Map<string, number>[]): Map<string, number> {
  const merged = new Map<string, number>();
  for (const [file, seconds] of reports.flatMap((one) => [...one])) {
    merged.set(file, rounded((merged.get(file) ?? 0) + seconds));
  }
  return merged;
}

const seconds1 = (seconds: number | undefined): string =>
  seconds === undefined ? NO_NUMBER : `${seconds.toFixed(1)} s`;

/** A difference to the tenth it is shown at, so a change that rounds to nothing shows no sign. */
const shownChange = (seconds: number): string => signedSeconds(Math.round(seconds * 10) / 10);

function specRow(name: string, now: number | undefined, before: number | undefined | null) {
  const change =
    now === undefined || before === undefined || before === null
      ? NO_NUMBER
      : shownChange(now - before);
  const main = before === null ? NO_NUMBER : seconds1(before);
  return `| ${name} | ${main} | ${seconds1(now)} | ${change} |`;
}

/**
 * One row per e2e spec file: its seconds on `main` and on this pull request, the difference, and
 * the total. Empty when this pull request has no report; without `baseline` the `main` and change
 * columns have no numbers.
 */
export function renderSpecSeconds(
  current: ReadonlyMap<string, number>,
  baseline: ReadonlyMap<string, number> | null,
): string {
  if (current.size === 0) return '';
  const files = [...new Set([...current.keys(), ...(baseline?.keys() ?? [])])].sort(
    (a, b) => (current.get(b) ?? 0) - (current.get(a) ?? 0) || (a < b ? -1 : 1),
  );
  const total = (of: ReadonlyMap<string, number>) =>
    rounded([...of.values()].reduce((sum, value) => sum + value, 0));
  return [
    '',
    '### End-to-end seconds per spec',
    '',
    '| Spec | main | This pull request | Change |',
    '| --- | ---: | ---: | ---: |',
    ...files.map((file) =>
      specRow(
        codeSpan(file),
        current.get(file),
        baseline === null ? null : (baseline.get(file) ?? undefined),
      ),
    ),
    specRow('**Total**', total(current), baseline === null ? null : total(baseline)),
    '',
    'One run swings with the runner: the same tests measured 1.6x slower on a slow runner. This blocks nothing.',
    '',
  ].join('\n');
}

/** The comment's Markdown. `baselineSha` is the commit on `main` the report compared with. */
export function renderReport(report: Report, baselineSha: string | null): string {
  const { tests, seconds, rows, lines, missing, stale } = report;
  const summary = [
    COMMENT_MARKER,
    '### Tests in this pull request',
    '',
    '| | |',
    '| --- | --- |',
    `| Tests added | ${tests === null ? 'not compared' : signed(tests.added, String(tests.added))} |`,
    `| Seconds added | ${seconds === null ? 'not compared' : signedSeconds(seconds.added)} |`,
    `| Test lines per code line | ${ratio(lines)} |`,
    '',
  ];
  const left = rows.length - MAX_ROWS;
  const table =
    rows.length === 0
      ? []
      : [
          '| File | Tests | Seconds |',
          '| --- | ---: | ---: |',
          ...rows
            .slice(0, MAX_ROWS)
            .map(
              ({ file, tests: added, seconds: slower }) =>
                `| ${codeSpan(file)} | ${signed(added, String(added))} | ${signedSeconds(slower)} |`,
            ),
          '',
          ...(left > 0 ? [`and ${String(left)} more file${left === 1 ? '' : 's'}.`, ''] : []),
        ];
  const reason = why(missing);
  const sha = tests === null || baselineSha === null ? null : codeSpan(baselineSha);
  const compared = sha === null ? '' : ` against ${sha} on \`main\``;
  const leftOut =
    stale === 0 || sha === null
      ? []
      : [
          `${String(stale)} touched test ${stale === 1 ? 'file is' : 'files are'} left out: ${stale === 1 ? 'it' : 'they'} changed on \`main\` after ${sha}.`,
          '',
        ];
  const note =
    `Counts and seconds cover the Vitest files this pull request touched${compared}. ` +
    'Seconds vary between runs. Lines cover every test and code file. This blocks nothing.';
  const notes = [...(reason === null ? [] : [reason, '']), ...leftOut, note, ''];
  return [...summary, ...table, ...notes].join('\n');
}
