import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AgentSkillTool, type AgentSkillLink, errorText } from '@10db/contracts';
import { z } from 'zod';

import { inspectLink, kindOf, makeLink, removeLink } from './links';

const SKILL_NAME = '10db-task';

export class AgentSkillInstallError extends Error {
  override readonly name = 'AgentSkillInstallError';
}

/** Where 10db keeps its own copy of the skill. */
export function installedSkillDir(home: string): string {
  return join(home, '.10db', 'skills', SKILL_NAME);
}

/** The paths the skill is linked at, one per agent tool. */
export function skillLinkPaths(home: string): readonly { tool: AgentSkillTool; path: string }[] {
  return [
    { tool: AgentSkillTool.ClaudeCode, path: join(home, '.claude', 'skills', SKILL_NAME) },
    { tool: AgentSkillTool.Codex, path: join(home, '.agents', 'skills', SKILL_NAME) },
  ];
}

const VersionText = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{12}$/);

/** The version a skill folder's `VERSION` file holds; null when it is absent or not 12 hex digits. */
export function readSkillVersion(dir: string): string | null {
  try {
    const parsed = VersionText.safeParse(readFileSync(join(dir, 'VERSION'), 'utf8'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The installed copy's version and where each link stands; changes nothing. */
export function inspectAgentSkill(home: string): {
  installedVersion: string | null;
  links: AgentSkillLink[];
} {
  return {
    installedVersion: readSkillVersion(installedSkillDir(home)),
    links: skillLinkPaths(home).map(({ tool, path }) => ({
      tool,
      ...inspectLink(path, installedSkillDir(home)),
    })),
  };
}

const LEFTOVER_PREFIX = `.${SKILL_NAME}-`;

function isWhole(dir: string, version: string): boolean {
  return (
    readSkillVersion(dir) === version &&
    ['SKILL.md', 'tendb.mjs'].every((name) => kindOf(join(dir, name)).kind !== 'missing')
  );
}

/** Removes what an interrupted install left beside the copy: its `-new-` and `-old-` folders. */
function sweepLeftovers(skillsDir: string): void {
  for (const name of readdirSync(skillsDir)) {
    if (name.startsWith(LEFTOVER_PREFIX))
      // oxlint-disable-next-line 10db/no-sync-tree-removal -- a copy of the shipped skill, a few files
      rmSync(join(skillsDir, name), { recursive: true, force: true });
  }
}

/**
 * `rename` onto a non-empty folder fails, so the new copy is written beside the old one, the old one is
 * moved aside, the new one renamed in and the old one removed. A crash at any point leaves either a whole
 * copy or none, plus folders the next start sweeps.
 */
function copySkill(home: string, shippedDir: string, version: string): void {
  const dest = installedSkillDir(home);
  const skillsDir = dirname(dest);
  mkdirSync(skillsDir, { recursive: true });
  sweepLeftovers(skillsDir);
  if (isWhole(dest, version)) return;
  const tag = randomBytes(4).toString('hex');
  const fresh = join(skillsDir, `${LEFTOVER_PREFIX}new-${tag}`);
  const aside = join(skillsDir, `${LEFTOVER_PREFIX}old-${tag}`);
  cpSync(shippedDir, fresh, { recursive: true });
  if (kindOf(dest).kind !== 'missing') renameSync(dest, aside);
  renameSync(fresh, dest);
  // oxlint-disable-next-line 10db/no-sync-tree-removal -- a copy of the shipped skill, a few files
  rmSync(aside, { recursive: true, force: true });
}

/**
 * Makes the installed copy match the shipped one and links it where nothing of the builder's is: a link
 * of theirs, or a real folder or file, is left as it is. A copy that cannot be written throws; a link that
 * cannot be made is returned after the other is tried.
 */
export function installAgentSkill(home: string, shippedDir: string): AgentSkillInstallError | null {
  const version = readSkillVersion(shippedDir);
  if (version === null)
    throw new AgentSkillInstallError(`the shipped skill in ${shippedDir} has no valid VERSION`);
  try {
    copySkill(home, shippedDir, version);
  } catch (error) {
    throw new AgentSkillInstallError(errorText(error));
  }
  // Each link is tried even when the other failed; the first failure is kept.
  let failed: AgentSkillInstallError | null = null;
  for (const { path } of skillLinkPaths(home)) {
    try {
      makeLink(path, installedSkillDir(home));
    } catch (error) {
      failed ??= new AgentSkillInstallError(`${path}: ${errorText(error)}`);
    }
  }
  return failed;
}

/** Removes the links that resolve to 10db's copy, then the copy; what the builder put at a path stays. */
export function uninstallAgentSkill(home: string): void {
  try {
    for (const { path } of skillLinkPaths(home)) removeLink(path, installedSkillDir(home));
    // oxlint-disable-next-line 10db/no-sync-tree-removal -- a copy of the shipped skill, a few files
    rmSync(installedSkillDir(home), { recursive: true, force: true });
    const skillsDir = dirname(installedSkillDir(home));
    if (kindOf(skillsDir).kind !== 'missing') sweepLeftovers(skillsDir);
  } catch (error) {
    throw new AgentSkillInstallError(errorText(error));
  }
}
