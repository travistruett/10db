import { gitDirTails } from '../git';

/** The parts of a git directory that change what git runs or sees: its settings, its hooks, its local rules. */
export const GitDirPart = {
  Config: 'config',
  Hooks: 'hooks',
  Info: 'info',
} as const;
export type GitDirPart = (typeof GitDirPart)[keyof typeof GitDirPart];

/**
 * `rel` as APFS compares it: NFC and lowercase, so `.git/HOOKS/pre-commit` names the same file as
 * `.git/hooks/pre-commit`. Folded on every platform, so CI judges a path as a Mac does.
 */
export function foldCase(rel: string): string {
  return rel.normalize('NFC').toLowerCase();
}

/** A sample git ships in `hooks/`; git runs a hook only by its exact name, never a `.sample`. */
const SAMPLE_HOOK = /^hooks\/[^/]+\.sample$/;

/**
 * Which sensitive part of a git directory `rel` is in, at any depth (the checkout's own `.git/`, a linked
 * worktree's or a submodule's), case folded; null for anything else. A submodule's name may hold `/`, so any
 * split that could be one of these parts counts, and a submodule's reflog for a branch named `config` or
 * `hooks/…` matches too: a card is the safe error.
 */
export function gitDirPart(rel: string): GitDirPart | null {
  const tails = gitDirTails(foldCase(rel));
  if (tails.some((tail) => tail === 'config' || tail === 'config.worktree'))
    return GitDirPart.Config;
  if (
    tails.some((tail) => tail === 'hooks' || (tail.startsWith('hooks/') && !SAMPLE_HOOK.test(tail)))
  )
    return GitDirPart.Hooks;
  if (tails.some((tail) => tail === 'info' || tail.startsWith('info/'))) return GitDirPart.Info;
  return null;
}
