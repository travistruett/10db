import { isInsideClaudeCodeBookkeeping } from '../git';

export interface GuardrailRow {
  /** How a card names it: "git guard", as in "A pull request changes your git guard". */
  readonly label: string;
  matches(rel: string): boolean;
}

/** A directory row matches the directory itself and everything under it. */
function directory(dir: string): (rel: string) => boolean {
  return (rel) => rel === dir || rel.startsWith(`${dir}/`);
}

function file(path: string): (rel: string) => boolean {
  return (rel) => rel === path;
}

/** Lefthook's accepted config names at the repository root, its local overrides included. */
const LEFTHOOK_CONFIG = /^\.?lefthook(-local)?\.ya?ml$/;

function anyOf(...tests: readonly ((rel: string) => boolean)[]): (rel: string) => boolean {
  return (rel) => tests.some((test) => test(rel));
}

const HOOKS = { label: 'hooks' } as const;

/**
 * The paths whose change the builder alone owns, as repository-relative paths with `/` separators. A file has
 * one row: the first that matches, so a specific file listed before `.claude/**` keeps its own label.
 */
export const GUARDRAIL_PATHS: readonly GuardrailRow[] = [
  { label: 'git guard', matches: directory('.claude/hooks') },
  { label: 'Codex rules', matches: directory('.codex/rules') },
  {
    label: 'standing approvals',
    matches: file('.claude/settings.json'),
  },
  {
    label: 'judge policy',
    matches: file('.claude/settings.local.json'),
  },
  {
    label: 'sandbox profile',
    matches: file('.codex/config.toml'),
  },
  { label: 'trust grants', matches: file('.10db/mcp-hosts.json') },
  { label: 'MCP servers', matches: file('.mcp.json') },
  {
    ...HOOKS,
    matches: anyOf(directory('.git/hooks'), directory('.claude'), directory('.codex'), (rel) =>
      LEFTHOOK_CONFIG.test(rel),
    ),
  },
  {
    label: 'CI workflows',
    matches: anyOf(directory('.github/workflows'), directory('.github/rulesets')),
  },
];

/**
 * The guardrail a path belongs to, or null. `hooksFolders` are the folders the repository's `core.hooksPath`
 * names; they are compared in either case, as the Mac's filesystem is. Claude Code's own bookkeeping matches
 * no row: it writes there unasked and never reads it back as config.
 */
export function guardrailOf(
  rel: string,
  hooksFolders: readonly string[] = [],
): { label: string } | null {
  if (isInsideClaudeCodeBookkeeping(rel)) return null;
  const row = GUARDRAIL_PATHS.find((candidate) => candidate.matches(rel));
  if (row) return { label: row.label };
  const folded = rel.toLowerCase();
  return hooksFolders.some((dir) => directory(dir.toLowerCase())(folded)) ? HOOKS : null;
}

/** Every path of `paths` that is a guardrail, in order, with its label. */
export function guardrailHits(
  paths: readonly string[],
  hooksFolders: readonly string[] = [],
): { path: string; label: string }[] {
  const hits: { path: string; label: string }[] = [];
  for (const path of paths) {
    const found = guardrailOf(path, hooksFolders);
    if (found) hits.push({ path, ...found });
  }
  return hits;
}
