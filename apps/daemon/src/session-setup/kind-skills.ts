import { realpathSync } from 'node:fs';
import { builderSkillName, type TrustSwitches } from '@10db/contracts';
import { readFrontmatter } from '../sandbox';
import { readRepoConfigFile } from '../sessions';
import type { SkillFolder } from './builder-skills';
import type { LeftOut } from './left-out';

/**
 * One of the builder's skills as text for a session with no plugin to load it from: its name, when to use
 * it (its frontmatter's description), where its other files are, then its body. Null when its `SKILL.md`
 * cannot be read. Only a skill the lane sandbox kept is passed here.
 */
export function inlineBuilderSkill(skill: SkillFolder): string | null {
  try {
    const text = readRepoConfigFile(skill.skillFile);
    if (text === null) return null;
    const read = readFrontmatter(text);
    if ('refused' in read) return null;
    const when = read.pairs.find(([key]) => key === 'description')?.[1];
    return [
      `# ${builderSkillName(skill.name)}`,
      ...(typeof when === 'string' && when.trim() !== '' ? [when.trim()] : []),
      `This skill's files are in ${realpathSync.native(skill.path)}.`,
      read.body.trim(),
    ].join('\n\n');
  } catch {
    // Gone or unreadable since the setup was planned; the caller says so.
    return null;
  }
}

/** The lines for the builder's skills a task's kinds name and a session starts without. */
export function kindSkillsLeftOut(folders: readonly string[], switches: TrustSwitches): LeftOut[] {
  return folders.map((folder) => ({
    what: builderSkillName(folder),
    why:
      !switches.yourSkills || switches.skills[folder] === false
        ? 'a kind of this task names it, but it is turned off in Settings › Trust'
        : 'a kind of this task names it, but this session could not load it',
  }));
}
