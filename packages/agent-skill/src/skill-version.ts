import { z } from 'zod';

const VersionText = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{12}$/);

/** How reading a `VERSION` file went. */
export const SkillVersionState = { Ok: 'ok', Missing: 'missing', Invalid: 'invalid' } as const;
export type SkillVersionState = (typeof SkillVersionState)[keyof typeof SkillVersionState];

export interface SkillVersionRead {
  /** Null unless the state is `ok`. */
  readonly version: string | null;
  readonly state: SkillVersionState;
}

const absent = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** The version a `VERSION` file holds: missing when there is no file, invalid when it can't be used. */
export function skillVersionIn(readFile: () => string): SkillVersionRead {
  try {
    const parsed = VersionText.safeParse(readFile());
    if (parsed.success) return { version: parsed.data, state: SkillVersionState.Ok };
    return { version: null, state: SkillVersionState.Invalid };
  } catch (error) {
    const state = absent(error) ? SkillVersionState.Missing : SkillVersionState.Invalid;
    return { version: null, state };
  }
}
