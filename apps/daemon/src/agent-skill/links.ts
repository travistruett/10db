import { lstatSync, mkdirSync, readlinkSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { AgentSkillLinkState } from '@10db/contracts';

import { realPathOrNull } from '../guard';

/**
 * Where a link leads. Only a target that does not exist is `dangling`; one that cannot be read (a folder
 * macOS privacy or its mode refuses) is `unknown` and is the builder's, never replaced.
 */
function resolveLink(path: string): 'dangling' | 'unknown' | { readonly real: string } {
  try {
    return { real: realpathSync.native(path) };
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'dangling' : 'unknown';
  }
}

type PathKind =
  | { readonly kind: 'missing' }
  | { readonly kind: 'link'; readonly text: string }
  | { readonly kind: 'other' };

export function kindOf(path: string): PathKind {
  try {
    const stat = lstatSync(path);
    return stat.isSymbolicLink() ? { kind: 'link', text: readlinkSync(path) } : { kind: 'other' };
  } catch {
    return { kind: 'missing' };
  }
}

/**
 * What a link path holds, judged by where a link resolves rather than by its text, so a relative link
 * to 10db's own copy (`ours`) counts as ours. A link to nothing is `dangling`: 10db may replace it.
 */
function judgeLink(
  path: string,
  ours: string,
): { state: AgentSkillLinkState; target: string | null; dangling: boolean } {
  const found = kindOf(path);
  if (found.kind === 'missing')
    return { state: AgentSkillLinkState.Missing, target: null, dangling: false };
  if (found.kind === 'other')
    return { state: AgentSkillLinkState.InTheWay, target: null, dangling: false };
  // The link itself is resolved, so a relative text is read against its real parent, as the system does.
  const resolved = resolveLink(path);
  if (resolved === 'dangling')
    return { state: AgentSkillLinkState.Missing, target: null, dangling: true };
  if (typeof resolved === 'object' && resolved.real === realPathOrNull(ours))
    return { state: AgentSkillLinkState.Linked, target: null, dangling: false };
  return { state: AgentSkillLinkState.PointsElsewhere, target: found.text, dangling: false };
}

/** Where a link path's parent folder really is when that folder is itself a link; null otherwise. */
function symlinkedParent(path: string): string | null {
  try {
    const parent = dirname(path);
    return lstatSync(parent).isSymbolicLink() ? realpathSync.native(parent) : null;
  } catch {
    return null;
  }
}

/** Where the link at `path` to 10db's `ours` stands; changes nothing. */
export function inspectLink(
  path: string,
  ours: string,
): {
  path: string;
  state: AgentSkillLinkState;
  target: string | null;
  parentLink: string | null;
} {
  const { state, target } = judgeLink(path, ours);
  return { path, state, target, parentLink: symlinkedParent(path) };
}

/** Links `ours` at `path` where nothing is, or where a link leads nowhere. */
export function makeLink(path: string, ours: string): void {
  const judged = judgeLink(path, ours);
  if (judged.state !== AgentSkillLinkState.Missing) return;
  if (judged.dangling) rmSync(path);
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(ours, path);
}

/** Removes the link at `path` when it resolves to `ours`; anything else there is the builder's and stays. */
export function removeLink(path: string, ours: string): void {
  const judged = judgeLink(path, ours);
  const found = kindOf(path);
  // A link written as the copy's own path stays ours after the copy is gone.
  const oursDangling = judged.dangling && found.kind === 'link' && found.text === ours;
  if (judged.state === AgentSkillLinkState.Linked || oursDangling) rmSync(path);
}
