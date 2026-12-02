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

/**
 * The files another task left uncommitted that a failed gate's output names, when they are all it blames:
 * at least one of `foreign` is named, none of the run's `own` files is, and every failing test file is
 * foreign. Any other failure, or one it cannot tell, is the run's own: null.
 */
export function foreignGateFailure(input: {
  readonly output: string;
  readonly failingTestFiles: readonly string[];
  readonly foreign: readonly string[];
  readonly own: readonly string[];
}): readonly string[] | null {
  const tokens = pathTokens(input.output);
  const foreign = named(tokens, input.foreign);
  if (foreign.length === 0) return null;
  if (named(tokens, input.own).length > 0) return null;
  if (!input.failingTestFiles.every((file) => touchedBy(file, input.foreign))) return null;
  return foreign.sort();
}
