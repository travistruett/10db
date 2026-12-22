import { z } from 'zod';

// Whether a project already has the upgrade a finding asks for, from the finding's words and the project's
// package.json. Pure, and it says yes only when the words name one package and one version: a finding it can't read
// that way stays open for the builder.

type Version = readonly [number, number, number];

/** What a finding asks to upgrade: the words between the verb and "to", and the version it ends on. */
export interface UpgradeAsk {
  readonly words: string;
  readonly version: Version;
}

/** "Update to 16.5.0", "Bump `next` from 16.4.1 to 16.5.0", within one sentence; a pre-release is not read. */
const ASK =
  /(?<!\bnot\s)(?<!n't\s)\b(?:update|upgrade|bump|move)\b((?:(?!\.\s)[^\n;]){0,80}?)\s+to\s+v?(\d+)\.(\d+)\.(\d+)(?![-+\w]|\.\d)/gi;

const Manifest = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

/** The one upgrade the text asks for; null when it asks for none, or for more than one version. */
export function upgradeAsk(text: string): UpgradeAsk | null {
  const asks = [...text.matchAll(ASK)].map((m): UpgradeAsk => ({
    words: (m[1] ?? '').replace(/\bfrom\s+v?\d[\w.]*/i, '').trim(),
    version: [Number(m[2]), Number(m[3]), Number(m[4])],
  }));
  const [first] = asks;
  if (first === undefined || new Set(asks.map((a) => a.version.join('.'))).size > 1) return null;
  // The same version asked for twice, once in a title: the ask that names something says what of.
  return asks.find((a) => a.words !== '') ?? first;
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

/**
 * Whether every manifest that holds the package is at or past the version asked for. The package is the one the ask
 * names; an ask that names nothing ("Update to 16.5.0") takes it from `about`, the finding's other words. An ask that
 * names something no manifest holds is about something else, and is not done.
 */
export function alreadyUpgraded(
  ask: UpgradeAsk,
  about: string,
  manifests: readonly string[],
): boolean {
  const held = manifests.flatMap(dependenciesOf);
  const text = ask.words === '' ? about : ask.words;
  const named = held.filter(
    ([name]) => names(text, name) || ask.words.toLowerCase() === name.toLowerCase(),
  );
  if (new Set(named.map(([name]) => name)).size !== 1) return false;
  return named.every(([, range]) => {
    const have = lowest(range);
    return have !== null && atLeast(have, ask.version);
  });
}
