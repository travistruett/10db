/** A node version as `[major, minor, patch]`. */
type Version = readonly [number, number, number];

const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** One comparator of a range, as a test on a version. */
type Test = (version: Version) => boolean;

/** What a comparator's version names: wildcards and missing parts are `null`. */
type NamedVersion = readonly [number, number | null, number | null];

const COMPARATOR = /^(>=|<=|>|<|=|\^|~)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/;

const wildcard = (part: string | undefined): boolean =>
  part === undefined || part === 'x' || part === 'X' || part === '*';

function partialOf(parts: readonly (string | undefined)[]): NamedVersion | null {
  const [major, minor, patch] = parts;
  if (major === undefined || wildcard(major)) return null;
  const minorValue = wildcard(minor) ? null : Number(minor);
  // A wildcard ends the version: `26.x.3` is not a version.
  const patchValue = minorValue === null || wildcard(patch) ? null : Number(patch);
  return [Number(major), minorValue, patchValue];
}

const floor = ([major, minor, patch]: NamedVersion): Version => [major, minor ?? 0, patch ?? 0];

/** The first version past everything a partial version names: `26` → 27.0.0, `26.13` → 26.14.0. */
function ceiling([major, minor, patch]: NamedVersion): Version {
  if (minor === null) return [major + 1, 0, 0];
  if (patch === null) return [major, minor + 1, 0];
  return [major, minor, patch + 1];
}

/** The first version `^` leaves: the leftmost non-zero part is the one that may not change. */
function caretCeiling([major, minor, patch]: NamedVersion): Version {
  if (major > 0 || minor === null) return [major + 1, 0, 0];
  if (minor > 0 || patch === null) return [0, minor + 1, 0];
  return [0, 0, patch + 1];
}

const atLeast =
  (bound: Version): Test =>
  (version) =>
    compare(version, bound) >= 0;
const below =
  (bound: Version): Test =>
  (version) =>
    compare(version, bound) < 0;

function comparator(token: string): Test | null {
  const match = COMPARATOR.exec(token);
  if (match === null) return null;
  const partial = partialOf(match.slice(2));
  const [, op = '='] = match;
  // `*` alone matches every version.
  if (partial === null) return match[2] !== undefined && wildcard(match[2]) ? () => true : null;
  const from = floor(partial);
  const to = ceiling(partial);
  const whole = partial[1] !== null && partial[2] !== null;
  switch (op) {
    case '>=':
      return atLeast(from);
    case '>':
      return atLeast(to);
    case '<':
      return below(from);
    case '<=':
      return below(to);
    case '^': {
      const [lower, upper] = [atLeast(from), below(caretCeiling(partial))];
      return (version) => lower(version) && upper(version);
    }
    case '~': {
      const [lower, upper] = [
        atLeast(from),
        below(partial[1] === null ? to : ceiling([partial[0], partial[1], null])),
      ];
      return (version) => lower(version) && upper(version);
    }
    default: {
      // Exact, or an x-range such as `26` or `26.13`.
      if (whole) return (version) => compare(version, from) === 0;
      const [lower, upper] = [atLeast(from), below(to)];
      return (version) => lower(version) && upper(version);
    }
  }
}

/** A range's alternatives (`||`), each the comparators (space-separated) that must all hold. */
function parseRange(spec: string): readonly (readonly Test[])[] | null {
  // `>= 26` is one comparator.
  const tight = spec.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1');
  const alternatives: Test[][] = [];
  for (const alternative of tight.split('||')) {
    const tokens = alternative
      .trim()
      .split(/\s+/)
      .filter((token) => token !== '');
    if (tokens.length === 0) return null;
    const tests: Test[] = [];
    for (const token of tokens) {
      const test = comparator(token);
      if (test === null) return null;
      tests.push(test);
    }
    alternatives.push(tests);
  }
  return alternatives;
}

/** Whether `spec` is a node version or range this module can decide; `lts`, `latest` and the like are not. */
export function isNodeSpec(spec: string): boolean {
  return parseRange(spec) !== null;
}

/**
 * Whether `version` (`26.13.0`) is in `spec`: an exact version, a prefix (`26`, `26.13`), an x-range,
 * `>=`, `>`, `<`, `<=`, `^`, `~`, comparators joined by spaces (and) and `||` (or). False for a
 * spec it can't read.
 */
export function nodeSatisfies(version: string, spec: string): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  const alternatives = parseRange(spec);
  if (match === null || alternatives === null) return false;
  const parsed: Version = [Number(match[1]), Number(match[2]), Number(match[3])];
  return alternatives.some((tests) => tests.every((test) => test(parsed)));
}

/** The newest of `versions` (`26.13.0`), or undefined when there are none. */
export function newestVersion(versions: readonly string[]): string | undefined {
  const parsed = (version: string): Version => {
    const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number);
    return [major, minor, patch];
  };
  return [...versions].sort((a, b) => compare(parsed(a), parsed(b))).at(-1);
}
