import { parseShell } from '../guard';
import { shellWord } from '../git';

// The command that serves a web package on the port 10db gives it, worked out from the package's scripts
// alone. Pure: `serve-inputs.ts` reads the files.

export const PackageManager = { Pnpm: 'pnpm', Npm: 'npm', Yarn: 'yarn', Bun: 'bun' } as const;
export type PackageManager = (typeof PackageManager)[keyof typeof PackageManager];

export const Framework = {
  Vite: 'vite',
  Next: 'next',
  Astro: 'astro',
  Nuxt: 'nuxt',
  Webpack: 'webpack',
  ReactScripts: 'react-scripts',
  Other: 'other',
} as const;
export type Framework = (typeof Framework)[keyof typeof Framework];

export interface WebPackage {
  /** Relative to the repository root; '' for the root. */
  readonly dir: string;
  readonly scripts: Readonly<Record<string, string>>;
  readonly manager: PackageManager;
}

export interface ServeCommand {
  readonly command: string;
  readonly framework: Framework;
  /** True when the command passes `$PORT` itself; false when only the env var carries it. */
  readonly namesPort: boolean;
}

/** The flag that points a manager's `run` and `exec` at a package folder; bun's goes after its `run`. */
const IN_PACKAGE: Readonly<Record<'pnpm' | 'npm' | 'yarn', string>> = {
  pnpm: '--dir',
  npm: '--prefix',
  yarn: '--cwd',
};

/** Flags before a script name that point at a package, each taking the next word. */
const PACKAGE_FLAGS: ReadonlySet<string> = new Set([
  '--dir',
  '--filter',
  '-C',
  '--prefix',
  '--cwd',
  '-F',
]);

/** Programs that run several commands or hand the run to a task graph: the script is chained. */
const RUNNERS: ReadonlySet<string> = new Set([
  'concurrently',
  'run-p',
  'run-s',
  'npm-run-all',
  'turbo',
  'nx',
  'lerna',
]);

const HOST = '127.0.0.1';

interface FrameworkRule {
  readonly framework: Framework;
  /** Flags, with whether each takes a value, that the added port and host args replace. */
  readonly dropped: ReadonlyMap<string, boolean>;
  readonly added: readonly string[];
  /** Whether the added args carry `$PORT`. */
  readonly namesPort: boolean;
  /** Assignments set ahead of the command. */
  readonly env?: readonly string[];
}

const LONG_FORM = new Map([
  ['--port', true],
  ['--host', true],
]);

const VITE: FrameworkRule = {
  framework: Framework.Vite,
  dropped: new Map([...LONG_FORM, ['--strictPort', false]]),
  added: ['--port', '$PORT', '--strictPort', '--host', HOST],
  namesPort: true,
};
const NEXT: FrameworkRule = {
  framework: Framework.Next,
  dropped: new Map([
    ['-p', true],
    ['--port', true],
    ['-H', true],
    ['--hostname', true],
  ]),
  added: ['-p', '$PORT', '-H', HOST],
  namesPort: true,
};
const dev = (framework: Framework): FrameworkRule => ({
  framework,
  dropped: new Map(LONG_FORM),
  added: ['--port', '$PORT', '--host', HOST],
  namesPort: true,
});
const REACT_SCRIPTS: FrameworkRule = {
  framework: Framework.ReactScripts,
  dropped: new Map(),
  added: [],
  namesPort: false,
  env: [`HOST=${HOST}`],
};

/** The rule for a script's single command, from its program and first argument; null for any other. */
function ruleOf(words: readonly string[]): FrameworkRule | null {
  const [program, first] = words;
  switch (program) {
    case 'vite':
      return first === undefined || first.startsWith('-') || first === 'dev' || first === 'serve'
        ? VITE
        : null;
    case 'react-router':
      return first === 'dev' ? VITE : null;
    case 'remix':
      return first === 'vite:dev' ? VITE : null;
    case 'next':
      return first === 'dev' ? NEXT : null;
    case 'astro':
      return first === 'dev' ? dev(Framework.Astro) : null;
    case 'nuxt':
    case 'nuxi':
      return first === 'dev' ? dev(Framework.Nuxt) : null;
    case 'webpack':
      return first === 'serve' ? dev(Framework.Webpack) : null;
    case 'webpack-dev-server':
      return dev(Framework.Webpack);
    case 'react-scripts':
      return first === 'start' ? REACT_SCRIPTS : null;
    case undefined:
    default:
      return null;
  }
}

/** The words of a script that is one plain command, or null when it is chained or can't be read. */
function singleCommand(script: string): string[] | null {
  const { segments: all, certain } = parseShell(script.replace(/\n$/, ''));
  const segments = all.filter((s) => s.words.length > 0);
  const [only] = segments;
  if (!certain || segments.length !== 1 || only === undefined) return null;
  if (!only.wordsCertain || only.nested.length > 0 || only.separator !== '') return null;
  if (only.dynamicWords.some(Boolean)) return null;
  const [program] = only.words;
  if (program === undefined || program.includes('=') || RUNNERS.has(program)) return null;
  if (only.words.some((w) => /^(?:\d+|&)?[<>]/.test(w))) return null;
  return only.words;
}

/** `words` without the flags `rule` replaces, each with the value it takes (`--port=1` is one word). */
function withoutDropped(words: readonly string[], rule: FrameworkRule): string[] {
  const kept: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] ?? '';
    const [flag = ''] = word.split('=', 1);
    const takesValue = rule.dropped.get(flag);
    if (takesValue === undefined) {
      kept.push(word);
    } else if (takesValue && !word.includes('=')) {
      const next = words[i + 1];
      if (next !== undefined && !next.startsWith('-')) i += 1;
    }
  }
  return kept;
}

/**
 * The script a preview command runs, when it is `<pm> [--dir X|--filter X|-C X] [run] <script>` and nothing
 * else; null otherwise.
 */
function previewScript(previewCommand: string | null): string | null {
  if (previewCommand === null) return null;
  const words = singleCommand(previewCommand);
  const [program] = words ?? [];
  if (words === null || program === undefined) return null;
  if (!Object.values(PackageManager).some((pm) => pm === program)) return null;
  let i = 1;
  for (;;) {
    const word = words[i] ?? '';
    if (PACKAGE_FLAGS.has(word)) i += 2;
    else if (PACKAGE_FLAGS.has(word.split('=', 1)[0] ?? '') && word.includes('=')) i += 1;
    else break;
  }
  if (words[i] === 'run' || words[i] === 'run-script') i += 1;
  const script = words[i];
  return script === undefined || script.startsWith('-') ? null : script;
}

/** The script a package serves with: the preview command's, else `dev`, else `start`. */
function serveScript(
  scripts: Readonly<Record<string, string>>,
  previewCommand: string | null,
): string | null {
  const named = previewScript(previewCommand);
  for (const name of [named, 'dev', 'start']) {
    if (name !== null && Object.hasOwn(scripts, name)) return name;
  }
  return null;
}

/**
 * `args` run by `verb` (`exec` a package's binary, `run` its script) in the package's folder, `env` set
 * first. Each form was run on a Mac to start in the folder: npm's `exec` has no folder flag, so it runs after
 * a `cd`, and bun's flag follows its `run`.
 */
function inFolder(
  pkg: WebPackage,
  verb: 'exec' | 'run',
  args: readonly string[],
  env: readonly string[],
): string {
  const dir = shellWord(pkg.dir);
  const at = pkg.dir !== '';
  const set = (words: readonly string[]): string => [...env, ...words].join(' ');
  switch (pkg.manager) {
    case PackageManager.Bun:
      return set(['bun', 'run', ...(at ? ['--cwd', dir] : []), ...args]);
    case PackageManager.Npm:
      if (verb === 'run') return set(['npm', ...(at ? ['--prefix', dir] : []), 'run', ...args]);
      return `${at ? `cd ${dir} && ` : ''}${set(['npm', 'exec', '--', ...args])}`;
    case PackageManager.Pnpm:
    case PackageManager.Yarn:
      return set([pkg.manager, ...(at ? [IN_PACKAGE[pkg.manager], dir] : []), verb, ...args]);
  }
}

/**
 * The web package of a pass: for each page file, the nearest package at or above it that has a script to
 * serve with (the preview command's, `dev` or `start`); the package that is nearest for the most page files
 * wins, then the deepest. With no page files it is the root's, else the only package with one. Null when
 * none.
 */
export function webPackageOf(
  packages: readonly WebPackage[],
  pageFiles: readonly string[],
  previewCommand: string | null = null,
): WebPackage | null {
  const serving = packages.filter((p) => serveScript(p.scripts, previewCommand) !== null);
  if (pageFiles.length === 0) {
    const root = serving.find((p) => p.dir === '');
    return root ?? (serving.length === 1 ? (serving[0] ?? null) : null);
  }
  const files = new Map<WebPackage, number>();
  for (const file of pageFiles) {
    let nearest: WebPackage | null = null;
    for (const p of serving) {
      const inside = p.dir === '' || file.startsWith(`${p.dir}/`);
      if (inside && (nearest === null || p.dir.length > nearest.dir.length)) nearest = p;
    }
    if (nearest !== null) files.set(nearest, (files.get(nearest) ?? 0) + 1);
  }
  let best: WebPackage | null = null;
  let bestCount = 0;
  for (const [p, count] of files) {
    const deeper = best !== null && count === bestCount && p.dir.length > best.dir.length;
    if (count > bestCount || deeper) {
      best = p;
      bestCount = count;
    }
  }
  return best;
}

/**
 * How to serve `pkg` on `$PORT`: a single command is run through the manager's `exec` with its own port
 * and host args replaced by the framework's; a chained or unreadable script is run as itself, `PORT` alone
 * carrying the port. Null when the package has no script to serve with.
 */
export function inferServeCommand(
  pkg: WebPackage,
  previewCommand: string | null,
): ServeCommand | null {
  const name = serveScript(pkg.scripts, previewCommand);
  const script = name === null ? undefined : pkg.scripts[name];
  if (name === null || script === undefined) return null;
  const words = singleCommand(script);
  if (words === null) {
    const script = /^[\w:.-]+$/.test(name) ? name : shellWord(name);
    return {
      command: inFolder(pkg, 'run', [script], []),
      framework: Framework.Other,
      namesPort: false,
    };
  }
  const rule = ruleOf(words);
  const kept = rule === null ? words : withoutDropped(words, rule);
  const args = [...kept.map(shellWord), ...(rule?.added ?? [])];
  return {
    command: inFolder(pkg, 'exec', args, rule?.env ?? []),
    framework: rule?.framework ?? Framework.Other,
    namesPort: rule?.namesPort ?? false,
  };
}
