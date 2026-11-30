/**
 * How Claude Code lists one skill (its `skillOverrides` setting): `name-only` lists it without its
 * description and keeps it invocable; `user-invocable-only` hides it from the model; `off` hides it.
 */
export const SkillListing = {
  On: 'on',
  NameOnly: 'name-only',
  UserInvocableOnly: 'user-invocable-only',
  Off: 'off',
} as const;
export type SkillListing = (typeof SkillListing)[keyof typeof SkillListing];

/** Claude Code's `skillOverrides`: a listing per skill name, `<plugin>:<skill>` for a plugin's. */
export type SkillOverrides = Readonly<Record<string, SkillListing>>;

/**
 * What a session's setup asks the lane sandbox to bring along: the builder's skill folders, the plugins to
 * load and the project's cleaned definition files. The sandbox judges every real path before it opens one.
 */
export interface SetupInput {
  readonly skills: readonly {
    readonly name: string;
    /** The folder as found; it may be a link. */
    readonly path: string;
    /** The real path of its `SKILL.md`. */
    readonly skillFile: string;
  }[];
  readonly plugins: readonly { readonly id: string; readonly path: string }[];
  readonly projectFiles: readonly {
    /** Under the `project` plugin's root. */
    readonly relative: string;
    /** Where it was read, under the checkout. */
    readonly source: string;
    readonly content: Buffer;
    readonly mode: number;
  }[];
  /**
   * The listings already decided: the builder's own overrides and the claude.ai-synced skills'. Each kept
   * plugin's skills are added name-only, a name here keeping its listing. Absent, none is decided yet.
   */
  readonly skillOverrides?: SkillOverrides;
}
