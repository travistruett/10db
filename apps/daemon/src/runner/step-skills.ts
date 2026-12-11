import { builderSkillName, SkillName, type KindSkill } from '@10db/contracts';

/**
 * The skills one step names: its persona's, then each of the task's kinds', each named once, in that
 * order. A persona-less step takes only the kinds'. A persona is stored with names as text, so a name
 * the harness does not ship is dropped. A build step that plans first loads the planning skill too.
 */
export function stepSkills(
  persona: { readonly skills: readonly string[] } | null,
  kinds: readonly { readonly skills: readonly KindSkill[] }[],
  step: { readonly plansFirst: boolean },
): KindSkill[] {
  const fromPersona = (persona?.skills ?? []).flatMap((name) => {
    const known = SkillName.safeParse(name);
    return known.success ? [known.data] : [];
  });
  return [
    ...new Set([
      ...fromPersona,
      ...kinds.flatMap((kind) => kind.skills),
      ...(step.plansFirst ? [SkillName.enum.planning] : []),
    ]),
  ];
}

/**
 * A step's skills against the builder's skills one session loaded, by folder name: the names the session
 * can use, and the folders of the builder's skills a kind names that it did not load.
 */
export function loadableSkills(
  skills: readonly KindSkill[],
  loaded: readonly string[],
): { named: KindSkill[]; missing: string[] } {
  const loadedNames = new Set<string>(loaded.map(builderSkillName));
  const craft = new Set<string>(SkillName.options);
  const named = skills.filter((name) => craft.has(name) || loadedNames.has(name));
  const missing = skills
    .filter((name) => !named.includes(name))
    .map((name) => name.slice(builderSkillName('').length));
  return { named, missing };
}
