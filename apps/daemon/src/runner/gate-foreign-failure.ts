import { touchedBy, withoutColour } from '../delivery';
import { namesWhole } from './check-targets';

/** A path as a runner or linter prints one has an extension. */
const HAS_EXTENSION = /\.[A-Za-z]\w*$/;

/**
 * The `paths` the output names: each whole, as printed from the repository or under one of its `roots`,
 * or by its end as printed from inside its own package.
 */
function named(output: string, paths: readonly string[], roots: readonly string[]): string[] {
  return paths.filter((path) => {
    if (!HAS_EXTENSION.test(path)) return false;
    const segments = path.split('/');
    // Only the whole path can stand under a root: its end there would be another file.
    return segments.some((_, from) =>
      namesWhole(output, segments.slice(from).join('/'), from === 0 ? roots : []),
    );
  });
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
  /** The checkout's absolute paths, which may lead a path in the output. */
  readonly roots: readonly string[];
}): NamedGateFiles {
  // A gate that prints in colour ends a path with an escape code.
  const output = withoutColour(input.output);
  const foreign = named(output, input.foreign, input.roots).sort();
  const ownNamed =
    named(output, input.own, input.roots).length > 0 ||
    !input.failingTestFiles.every((file) => touchedBy(file, input.foreign));
  return { foreign, ownNamed };
}
