import { z } from 'zod';

// Whether a project already has the upgrade a finding asks for, from the finding's words and the project's
// package.json. Pure, and it says yes only when each ask names one package and all of them one version: a finding it
// can't read that way stays open for the builder.

type Version = readonly [number, number, number];

/** What a finding asks to upgrade: the words between each verb and its "to", and the one version they all end on. */
export interface UpgradeAsk {
  /** Empty when no ask names anything ("Update to 16.5.0"). */
  readonly words: readonly string[];
  readonly version: Version;
}

/** "Update to 16.5.0", "Bump `next` from 16.4.1 to 16.5.0", within one sentence; a pre-release is not read. */
const ASK =
  /\b(?:update|upgrade|bump|move)\b((?:(?!\.\s)[^\n;]){0,80}?)\s+to\s+v?(\d+)\.(\d+)\.(\d+)(?![-+\w]|\.\d)/gi;

/** Words that turn a sentence's ask around: a warning, a delay or a way back, which a newer version doesn't settle. */
const TURNED =
  /\b(?:not|never|avoid|hold|wait|until|unless|before|without|instead|back|revert|downgrade)\b|n't\b/i;

/** The sentence up to an ask, with the ask's own words, where such a word would stand. */
const leadOf = (text: string, ask: RegExpExecArray): string =>
  (text
    .slice(0, ask.index)
    .split(/[.;!?]\s|\n/)
    .at(-1) ?? '') + (ask[1] ?? '');

const Manifest = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

/** The upgrade the text asks for; null when it asks for none, for more than one version, or against one. */
export function upgradeAsk(text: string): UpgradeAsk | null {
  const asks = [...text.matchAll(ASK)];
  const versions = asks.map((m): Version => [Number(m[2]), Number(m[3]), Number(m[4])]);
  const [version] = versions;
  if (version === undefined || new Set(versions.map((v) => v.join('.'))).size > 1) return null;
  if (asks.some((m) => TURNED.test(leadOf(text, m)))) return null;
  const words = asks.map((m) => (m[1] ?? '').replace(/\bfrom\s+v?\d[\w.]*/i, '').trim());
  return { words: words.filter((w) => w !== ''), version };
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether the text means the package and not an everyday word: in backticks, with its `.js`, or right before a
 * version. A scoped name, or one that ends in `.js`, is never an everyday word.
 */
function names(text: string, name: string): boolean {
  const plain = !name.startsWith('@') && !name.endsWith('.js');
  const after = plain ? '(?:\\.js\\b|\\s+v?\\d)' : '(?![\\w/-])';
  return new RegExp(`\`${escaped(name)}\`|(?<![\\w@/.-])${escaped(name)}${after}`, 'i').test(text);
}

/** The lowest version a range allows; null for one that is not a plain, `^` or `~` version. */
function lowest(range: string): Version | null {
  const m = /^[~^]?v?(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
}

const atLeast = (have: Version, want: Version): boolean => {
  for (const i of [0, 1, 2] as const) if (have[i] !== want[i]) return have[i] > want[i];
  return true;
};

function dependenciesOf(manifest: string): [string, string][] {
  let json: unknown;
  try {
    json = JSON.parse(manifest);
  } catch {
    return [];
  }
  const read = Manifest.safeParse(json);
  return read.success
    ? Object.entries({ ...read.data.dependencies, ...read.data.devDependencies })
    : [];
}

/** The packages held that the words name: exactly one by its own name, and all of any `@scope/*` beside it; else none. */
function namedIn(words: string, held: readonly [string, string][]): [string, string][] {
  const own = held.filter(
    ([name]) => names(words, name) || words.toLowerCase() === name.toLowerCase(),
  );
  if (new Set(own.map(([name]) => name)).size !== 1) return [];
  const scopes = [...words.matchAll(/(@[\w.-]+\/)\*/g)].map((m) => m[1] ?? '');
  return [...own, ...held.filter(([name]) => scopes.some((scope) => name.startsWith(scope)))];
}

/**
 * Whether every manifest that holds what is asked for is at or past the version. An ask that names nothing ("Update to
 * 16.5.0") takes its package from `about`, the finding's other words. One that names something no manifest holds is
 * about something else, and is not done.
 */
export function alreadyUpgraded(
  ask: UpgradeAsk,
  about: string,
  manifests: readonly string[],
): boolean {
  const held = manifests.flatMap(dependenciesOf);
  return (ask.words.length === 0 ? [about] : ask.words).every((words) => {
    const named = namedIn(words, held);
    return (
      named.length > 0 &&
      named.every(([, range]) => {
        const have = lowest(range);
        return have !== null && atLeast(have, ask.version);
      })
    );
  });
}
