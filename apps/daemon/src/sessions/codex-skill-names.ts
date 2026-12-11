import { realpathSync } from 'node:fs';
import { basename, sep } from 'node:path';
import type { z } from 'zod';
import { COMMAND_SKILLS_DIR } from '../sandbox';
import type { SkillsListResponse } from './codex-protocol';

/**
 * Codex lists a skill by the name its `SKILL.md` gives, so two of a session's skills can list under one and
 * the model can't tell which it opens. All but one of each name are turned off for the thread, by path.
 */

type ListedSkill = z.infer<typeof SkillsListResponse>['data'][number]['skills'][number];

export interface RepeatedSkills {
  /** The thread's `skills.config` rows. */
  readonly off: readonly { readonly path: string; readonly enabled: false }[];
  /** What the session is told of them; null when no name repeats. */
  readonly note: string | null;
}

export const NO_REPEATED_SKILLS: RepeatedSkills = { off: [], note: null };

/** Codex's scope for the skills it ships with. */
const BUNDLED_SCOPE = 'system';

/** The real folder of the commands carried as skills, among the session's roots. */
function commandsFolder(roots: readonly string[]): string | null {
  const root = roots.find((path) => basename(path) === COMMAND_SKILLS_DIR);
  if (root === undefined) return null;
  try {
    return realpathSync.native(root);
  } catch {
    return root;
  }
}

/**
 * What to turn off of the skills Codex listed. Of one name, a skill of the setup or the project stays over a
 * command carried as one, and either over a skill Codex ships; between equals, the first listed.
 */
export function repeatedSkills(
  listed: z.infer<typeof SkillsListResponse>,
  roots: readonly string[],
): RepeatedSkills {
  const commands = commandsFolder(roots);
  const rank = (skill: ListedSkill): number => {
    if (skill.scope === BUNDLED_SCOPE) return 2;
    return commands !== null && skill.path.startsWith(`${commands}${sep}`) ? 1 : 0;
  };
  const skills = listed.data.flatMap((entry) => entry.skills).filter((skill) => skill.enabled);
  const kept = new Map<string, ListedSkill>();
  for (const skill of skills) {
    const first = kept.get(skill.name);
    if (first === undefined || rank(skill) < rank(first)) kept.set(skill.name, skill);
  }
  const repeats = skills.flatMap((skill) => {
    const stays = kept.get(skill.name);
    return stays === undefined || stays.path === skill.path ? [] : [{ skill, stays }];
  });
  if (repeats.length === 0) return NO_REPEATED_SKILLS;
  return {
    off: repeats.map(({ skill }) => ({ path: skill.path, enabled: false })),
    note: [
      'Note from 10db: left out of this session:',
      ...repeats.map(
        ({ skill, stays }) =>
          `- ${skill.path}: Codex lists it as \`${skill.name}\`, the same name as ${stays.path}, so the two could not be told apart`,
      ),
    ].join('\n'),
  };
}
