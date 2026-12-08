import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * Reads the text of a file at `relative` in a checkout, refusing a link anywhere on the way and
 * anything but a small regular file (`readRepoConfigFileIn`, which the caller passes: `sessions`
 * imports this module).
 */
export type ReadCheckoutFile = (checkout: string, relative: string) => string | null;

/** What a sandbox's commands are held to, and how the project's own lower counts are read. */
export interface CoreBudget {
  readonly share: number;
  readonly readCheckoutFile: ReadCheckoutFile;
}

/**
 * The variables that carry a sandbox's core budget, each to the runner that reads it. One that
 * overrides a project's own setting needs that setting read by `projectCeilings`
 * (`decisions/2026-12-04-lanes-and-gates-share-the-macs-cores.md`).
 */
export const CoreBudgetVariable = {
  Budget: 'TENDB_CORE_BUDGET',
  /** Vitest reads it over its config and over `--maxWorkers`. */
  Vitest: 'VITEST_MAX_WORKERS',
  /** pytest-xdist's `-n auto` and `-n logical`. */
  PytestXdist: 'PYTEST_XDIST_AUTO_NUM_WORKERS',
  /** Go programs, and `go test -p` with them. */
  Go: 'GOMAXPROCS',
  CargoBuild: 'CARGO_BUILD_JOBS',
  RustTest: 'RUST_TEST_THREADS',
  /**
   * The thread pool of Rust tools built on rayon: Oxlint, tsrs (`vp check`) and Oxfmt have no variable
   * of their own, only `--threads` or `--checkers` flags. Measured on `vp check` over this repo with
   * the variable at 1: 535% CPU became 145%.
   */
  Rayon: 'RAYON_NUM_THREADS',
} as const;
export type CoreBudgetVariable = (typeof CoreBudgetVariable)[keyof typeof CoreBudgetVariable];

/** The lower numbers a project's own files set, by the variable that would override them. */
export type CoreCeilings = Partial<Record<CoreBudgetVariable, number>>;

/** One sandbox's share of `cores`: an equal part for each busy lane and gate slot, never below 1. */
export function coreShare(cores: number, busyLanes: number, gateSlots: number): number {
  return Math.max(1, Math.floor(cores / Math.max(1, busyLanes + gateSlots)));
}

const workerCount = z.coerce.number().int().positive();

/** The lowest of `share` and what else asks for less. */
function lowest(share: number, ...others: readonly unknown[]): number {
  return Math.min(
    share,
    ...others.flatMap((other) => {
      const count = workerCount.safeParse(other);
      return count.success ? [count.data] : [];
    }),
  );
}

/**
 * The budget's variables for a command: each is `share`, or less where the env the command was given
 * or the project (`projectCeilings`) already asks for less.
 */
export function coreBudgetEnv(
  share: number,
  inherited: Readonly<Record<string, string>>,
  ceilings: CoreCeilings,
): Record<string, string> {
  return Object.fromEntries(
    Object.values(CoreBudgetVariable).map((name) => [
      name,
      String(lowest(share, inherited[name], ceilings[name])),
    ]),
  );
}

/** A literal in a project's file that sets a runner's count: its first group, or 1 with none. */
interface Setting {
  readonly variable: CoreBudgetVariable;
  readonly pattern: RegExp;
}

const VITEST_SETTINGS: readonly Setting[] = [
  /\bmaxWorkers["']?\s*:\s*(\d+)(?![\d%])/g,
  /--max-?[wW]orkers[= ]+(\d+)(?![\d%])/g,
  /\bfileParallelism["']?\s*[:=]\s*false\b/g,
  /--no-file-?[pP]arallelism\b/g,
  /\bsingle(?:Fork|Thread)["']?\s*:\s*true\b/g,
].map((pattern) => ({ variable: CoreBudgetVariable.Vitest, pattern }));

/** `--threads=N`, which Oxlint (and `vp lint`) takes; a lower one in a gate command stays. */
const RAYON_SETTINGS: readonly Setting[] = [
  { variable: CoreBudgetVariable.Rayon, pattern: /--threads[= ]+(\d+)(?![\d%])/g },
];

const CARGO_SETTINGS: readonly Setting[] = [
  { variable: CoreBudgetVariable.CargoBuild, pattern: /^\s*jobs\s*=\s*(\d+)/gm },
  {
    // `[env]` never replaces a variable that is already set, so the budget would.
    variable: CoreBudgetVariable.RustTest,
    pattern: /\bRUST_TEST_THREADS\s*=\s*(?:\{\s*value\s*=\s*)?["']?(\d+)/g,
  },
  {
    variable: CoreBudgetVariable.Rayon,
    pattern: /\bRAYON_NUM_THREADS\s*=\s*(?:\{\s*value\s*=\s*)?["']?(\d+)/g,
  },
];

const VITEST_FILE =
  /^(?:package\.json|vite(?:st)?[.-].*(?:config|workspace).*\.(?:[cm]?[jt]s|json))$/;
const CARGO_FILE = /^config(?:\.toml)?$/;
const CARGO_DIR = '.cargo';
/** How far below the checkout a project's config is looked for, and how much of it is read. */
const MAX_DEPTH = 2;
const MAX_DIRECTORIES = 400;
const MAX_FILES = 200;

/** The file's text, or '' for one that is gone or refused: it then sets no ceiling. */
function configText(checkout: string, relative: string, read: ReadCheckoutFile): string {
  try {
    return read(checkout, relative) ?? '';
  } catch {
    return '';
  }
}

function entriesOf(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** The text of every config file of the project's that sets a worker count, with what it may set. */
function projectConfigs(
  checkout: string,
  read: ReadCheckoutFile,
): { text: string; settings: readonly Setting[] }[] {
  const found: { relative: string; settings: readonly Setting[] }[] = [];
  const queue = [{ dir: '', depth: 0 }];
  // `queue` grows while it is walked, so the nearest directories come first.
  for (const [index, { dir, depth }] of queue.entries()) {
    if (index >= MAX_DIRECTORIES || found.length >= MAX_FILES) break;
    for (const entry of entriesOf(join(checkout, dir))) {
      const relative = join(dir, entry.name);
      if (entry.isFile() && VITEST_FILE.test(entry.name))
        found.push({ relative, settings: VITEST_SETTINGS });
      if (!entry.isDirectory()) continue;
      if (entry.name === CARGO_DIR)
        for (const file of entriesOf(join(checkout, relative)))
          if (file.isFile() && CARGO_FILE.test(file.name))
            found.push({ relative: join(relative, file.name), settings: CARGO_SETTINGS });
      if (depth < MAX_DEPTH && entry.name !== 'node_modules' && !entry.name.startsWith('.'))
        queue.push({ dir: relative, depth: depth + 1 });
    }
  }
  return found
    .slice(0, MAX_FILES)
    .map(({ relative, settings }) => ({ text: configText(checkout, relative, read), settings }));
}

/**
 * The lowest worker counts the project sets for itself, in its configs and in `commands` (its gate
 * command), where the budget's variables would override them with a higher one. Only literals are
 * seen: a computed count is not. Nothing but numbers leaves here.
 */
export function projectCeilings(
  checkout: string,
  commands: readonly string[],
  read: ReadCheckoutFile,
): CoreCeilings {
  const ceilings: CoreCeilings = {};
  const sources = [
    ...projectConfigs(checkout, read),
    ...commands.map((text) => ({ text, settings: [...VITEST_SETTINGS, ...RAYON_SETTINGS] })),
  ];
  for (const { text, settings } of sources)
    for (const { variable, pattern } of settings)
      for (const match of text.matchAll(pattern)) {
        const count = workerCount.safeParse(match[1] ?? 1);
        if (!count.success) continue;
        ceilings[variable] = Math.min(count.data, ceilings[variable] ?? count.data);
      }
  return ceilings;
}

/** The line of a session's instructions that names its budget. */
export function coreBudgetRule(budget: number): string {
  const n = String(budget);
  return `Your core budget is ${n}: run no more test or build workers than that. 10db sets it in the environment for Vitest, pytest -n auto, Go, Cargo and the Rust linters; where you pass a count (pytest -n, make -j) use ${n} or less, and pass --maxWorkers=${n} to Jest and --workers=${n} to Playwright. A lower number the project sets stays. For fewer Vitest workers set ${CoreBudgetVariable.Vitest}: it wins over --maxWorkers.`;
}
