import { z } from 'zod';

/** The craft skills the harness plugin ships; a kind names them to load them in every step of its tasks. */
export const SKILL_NAMES = [
  'planning',
  'test-first',
  'review-checklist',
  'brainstorming',
  'handoff',
] as const;

export const SkillName = z.enum(SKILL_NAMES);
export type SkillName = z.infer<typeof SkillName>;

/** The plugin the builder's own skills load under in a session, so each is `yours:<folder>` there. */
export const BUILDER_SKILLS_PLUGIN = 'yours';

/** One of the builder's own skills, by its folder's name. The prefix keeps it apart from a craft skill. */
export const BuilderSkillName = z.templateLiteral([`${BUILDER_SKILLS_PLUGIN}:`, z.string().min(1)]);
export type BuilderSkillName = z.infer<typeof BuilderSkillName>;

export const builderSkillName = (folder: string): BuilderSkillName =>
  `${BUILDER_SKILLS_PLUGIN}:${folder}`;

/** A skill a kind names: a craft skill, or one of the builder's own. */
export const KindSkill = z.union([SkillName, BuilderSkillName]);
export type KindSkill = z.infer<typeof KindSkill>;
