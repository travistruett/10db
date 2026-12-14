import { resolve } from 'node:path';

export { runCommand, type CommandDeps } from './commands';
export { connectionFrom, httpApi } from './connection';
export { TendbError } from './errors';
export {
  callSkillTool,
  isSkillTool,
  skillToolList,
  type SkillTool,
  type SkillToolContext,
} from './mcp-tools';
export { SkillVersionState } from './skill-version';

/** The skill's hand-written files: `SKILL.md` and `README.md`. */
export const AGENT_SKILL_SOURCE_DIR = resolve(import.meta.dirname, '../skill');
export { buildAgentSkill, skillDigest } from './build';
