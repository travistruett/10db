import { touchedBy } from '../delivery';

/** A word of gate output shaped like a file path: no spaces, an extension, an optional `:line:col`. */
const PATH_TOKEN = /[\w@.+-]+(?:\/[\w@.+-]+)*\.[A-Za-z][\w]*(?=[:\s,)'"\]]|$)/g;

/** The path-like tokens of `output`, each as a runner prints a path (a leading `./` dropped). */
function pathTokens(output: string): string[] {
  const found = new Set<string>();
  for (const match of output.matchAll(PATH_TOKEN)) {
    const token = match[0].replace(/^(?:\.\/)+/, '');
    if (token !== '' && !token.startsWith('/')) found.add(token);
  }
  return [...found];
}

/** The `paths` the tokens name, as a test runner or linter prints them. */
function named(tokens: readonly string[], paths: readonly string[]): string[] {
  return paths.filter((path) => tokens.some((token) => touchedBy(token, [path])));
}

/** What a failed gate's output names among the files another task wrote, and whether it names the run's own. */
export interface NamedGateFiles {
  /** The `foreign` files the output names, sorted. */
  readonly foreign: readonly string[];
  /**
   * The output names a file of the run's `own`, or a failing test file that is not among `foreign`: the
   * failure is, at least in part, the run's.
   */
  readonly ownNamed: boolean;
}

/**
 * The files of `foreign` (what another task wrote) that a failed gate's output names, and whether the
 * output also names the run's own: one of its `own` files, or a failing test file that is not foreign.
 * Output that names none, or that cannot be read, names nothing.
 */
export function namedGateFiles(input: {
  readonly output: string;
  readonly failingTestFiles: readonly string[];
  readonly foreign: readonly string[];
  readonly own: readonly string[];
}): NamedGateFiles {
  const tokens = pathTokens(input.output);
  const foreign = named(tokens, input.foreign).sort();
  const ownNamed =
    named(tokens, input.own).length > 0 ||
    !input.failingTestFiles.every((file) => touchedBy(file, input.foreign));
  return { foreign, ownNamed };
}
