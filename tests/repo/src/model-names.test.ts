import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './workspace';

/** Non-test source that must never name a model: the catalogue and the accounts' lists say which exist. */
const SOURCE = [
  'apps/*/src/**/*.{ts,tsx}',
  'apps/daemon/scripts/**/*.ts',
  'packages/*/src/**/*.{ts,tsx}',
];

/** Test code and the helpers only tests import, which name models freely. */
const TEST_CODE =
  /\.test\.tsx?$|(^|[-/])fixtures?\.tsx?$|-fixtures?\.tsx?$|-test-support\.ts$|\/test\//;

/** A Claude Code alias, or an ID in the shape of Anthropic's, OpenAI's, Google's or Meta's. */
const MODEL_NAME =
  /\b(opus|sonnet|haiku|fable|claude-(?:opus|sonnet|haiku|fable|[0-9])[a-z0-9.-]*|chatgpt-[0-9][a-z0-9.-]*|gpt-(?:[0-9]|oss)[a-z0-9.-]*|o[0-9](?:-[a-z0-9.-]+)?|gemini-[a-z0-9.-]+|llama-?[0-9][a-z0-9.-]*)\b/gi;

interface Allowed {
  readonly file: string;
  /** The names the file may hold, lowercase. */
  readonly names: readonly string[];
  readonly reason: string;
}

/** Where a model name is the point of the code, each with why. */
const ALLOWED: readonly Allowed[] = [
  {
    file: 'packages/contracts/src/judge.ts',
    names: ['claude-haiku-5.5', 'claude-sonnet-5.5'],
    reason:
      'each second opinion starts on a model a replay showed settles it (limits, acceptance); a tier on an OpenRouter account can resolve to one that lets a production migration through',
  },
  {
    file: 'apps/daemon/src/shape/confinement.ts',
    names: ['opus', 'fable', 'sonnet', 'haiku'],
    reason:
      'the aliases Claude Code’s own Agent tool takes: they are its vocabulary, not a model 10db chose',
  },
  {
    file: 'apps/daemon/scripts/seed-factory-demo.ts',
    names: ['sonnet', 'opus'],
    reason:
      'dev-only demo rows the Factory shows; they sit on a paused account, so no run ever starts on these models',
  },
  {
    file: 'apps/daemon/scripts/eval-interviews/ask-model.ts',
    names: ['sonnet', 'opus'],
    reason:
      'an eval run by hand has no account to read models from: the aliases Claude Code and OpenRouter keep on the newest of a line, one for each tier the steps use, and EVAL_MODELS names any other',
  },
  {
    file: 'apps/daemon/src/trust/auto-mode-models.ts',
    names: ['opus', 'fable', 'sonnet', 'haiku'],
    reason:
      'the model families and aliases Claude Code’s auto mode is available on: its vocabulary, read from an ID, not a model 10db chose',
  },
  {
    file: 'apps/daemon/src/sessions/lane-tool-search.ts',
    names: ['haiku'],
    reason:
      'the family Claude Code gives no tool search, read from a lane’s model ID so 10db leaves the variable alone there: its vocabulary, not a model 10db chose',
  },
  {
    file: 'apps/daemon/src/mcp/capability-gaps.ts',
    names: ['opus', 'fable', 'sonnet', 'haiku'],
    reason:
      'the words a lane writes when it asks for a review by another model: the table reads the lane’s text, it picks no model',
  },
  {
    file: 'apps/daemon/src/conversation/picture-limits.ts',
    names: ['haiku', 'sonnet', 'opus'],
    reason:
      'the families and generations whose context window is under 1M, which take 100 pictures a request rather than 600: the API’s own split, read from an ID, not a model 10db chose',
  },
  {
    file: 'apps/daemon/src/catalogue/maker-lines.ts',
    names: ['claude-haiku', 'claude-sonnet', 'claude-opus', 'claude-fable'],
    reason:
      'the makers’ own lines: the rung each maker puts its families on, in its own words, keyed by family so a new release needs no change',
  },
];

function namesIn(file: string): Set<string> {
  return new Set(
    [...readFileSync(`${repoRoot}/${file}`, 'utf8').matchAll(MODEL_NAME)].map((m) =>
      m[0].toLowerCase(),
    ),
  );
}

/** Codex's protocol as its pinned release generates it: its own text, which 10db never edits. */
const GENERATED_CODE = 'apps/daemon/src/sessions/codex-generated/';

const sources = globSync(SOURCE, { cwd: repoRoot })
  .filter(
    (file) =>
      !TEST_CODE.test(file) && !file.startsWith(GENERATED_CODE) && !file.includes('node_modules'),
  )
  .sort();

describe('model names in source', () => {
  it('names no model outside the allowlist: the catalogue says which exist', () => {
    const stray = sources.flatMap((file) => {
      const allowed = new Set(ALLOWED.find((entry) => entry.file === file)?.names);
      return [...namesIn(file)]
        .filter((name) => !allowed.has(name))
        .map((name) => `${file}: ${name}`);
    });
    expect(stray).toEqual([]);
  });

  it.each(ALLOWED)('still needs its allowlist entry for $file ($reason)', ({ file, names }) => {
    expect(sources).toContain(file);
    expect([...namesIn(file)].sort()).toEqual([...names].sort());
  });
});
