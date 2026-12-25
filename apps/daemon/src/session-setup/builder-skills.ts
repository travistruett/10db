import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { installedSkillDir } from '../agent-skill';
import { foldPathCase } from '../guard';
import { OWN_SKILL_REASON, SWITCHED_OFF_REASON, type LeftOut } from './left-out';
import { SYNCED_SKILLS_FOLDER } from './skill-listing';

export interface SkillFolder {
  readonly name: string;
  /** The folder as found under the skills dir; it may be a link. */
  readonly path: string;
  /** The real path of its `SKILL.md`, through any link. */
  readonly skillFile: string;
}

/** The builder's skill dirs, in the order a name is first taken. */
const SKILL_DIRS = [
  ['.claude', 'skills'],
  ['.agents', 'skills'],
] as const;

function entries(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

type Found = { readonly skillFile: string } | { readonly refused: string };

function judgeEntry(path: string): Found {
  try {
    if (!statSync(path).isDirectory()) return { refused: 'not a folder' };
  } catch {
    return { refused: 'it leads nowhere' };
  }
  const skillFile = join(path, 'SKILL.md');
  try {
    lstatSync(skillFile);
  } catch {
    return { refused: 'no SKILL.md' };
  }
  try {
    const real = realpathSync.native(skillFile);
    if (!statSync(real).isFile()) return { refused: 'its SKILL.md leads nowhere' };
    return { skillFile: real };
  } catch {
    return { refused: 'its SKILL.md leads nowhere' };
  }
}

function realPathOrNull(path: string): string | null {
  try {
    return foldPathCase(realpathSync.native(path));
  } catch {
    return null;
  }
}

/**
 * The builder's skill folders under `~/.claude/skills` then `~/.agents/skills`, the first folder of a name
 * winning, names compared as the file system folds them. Real paths are not judged here: the lane sandbox judges each folder's and `SKILL.md`'s.
 * A name `isOn` turns off is left out from every folder, any that folds to it included, so none loads in its place.
 */
export function findBuilderSkills(
  home: string,
  isOn: (name: string) => boolean,
): { folders: SkillFolder[]; leftOut: LeftOut[] } {
  const folders: SkillFolder[] = [];
  const leftOut: LeftOut[] = [];
  const firstFrom = new Map<string, string>();
  const off = new Set<string>();
  const own = realPathOrNull(installedSkillDir(home));
  for (const [top, skills] of SKILL_DIRS) {
    for (const name of entries(join(home, top, skills))) {
      // Claude Code keeps the skills it syncs from claude.ai in one folder, which is no skill itself.
      if (name.startsWith('.') || (top === '.claude' && name === SYNCED_SKILLS_FOLDER)) continue;
      const shown = `~/${top}/${skills}/${name}`;
      const path = join(home, top, skills, name);
      const found = judgeEntry(path);
      if ('refused' in found) {
        leftOut.push({ what: shown, why: found.refused });
        continue;
      }
      if (own !== null && realPathOrNull(path) === own) {
        leftOut.push({ what: shown, why: OWN_SKILL_REASON });
        continue;
      }
      // Folded as the file system folds names: `Review` and `review` would be one link in the setup dir.
      const folded = foldPathCase(name);
      if (off.has(folded) || !isOn(name)) {
        off.add(folded);
        leftOut.push({ what: shown, why: SWITCHED_OFF_REASON });
        continue;
      }
      const first = firstFrom.get(folded);
      if (first !== undefined) {
        leftOut.push({ what: shown, why: `a skill named ${name} is already loaded from ${first}` });
        continue;
      }
      firstFrom.set(folded, shown);
      folders.push({ name, path, skillFile: found.skillFile });
    }
  }
  return { folders, leftOut };
}
