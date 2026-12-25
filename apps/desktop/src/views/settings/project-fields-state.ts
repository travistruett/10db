import type { ProjectDto } from '@10db/contracts';
import { useState } from 'react';
import { FIELD_HOMES } from './general-field-homes';
import { useDaemon } from '../../daemon/provider';
import { usePatchProject } from '../../daemon/queries';
import { saveError, useJoinSaveBar } from './settings-drafts';
import {
  checkGeneral,
  generalValues,
  sameSwitches,
  type GeneralErrors,
  type GeneralValues,
} from './general-values';

const isGeneralField = (name: string): name is keyof GeneralValues => name in FIELD_HOMES;

/** Keeps the fields the builder changed and moves the rest to the project's current values. */
function reseed(current: GeneralValues, seed: GeneralValues, next: GeneralValues): GeneralValues {
  const merged = { ...current };
  const follow = (key: keyof GeneralValues) => {
    const untouched =
      key === 'codexFeatures'
        ? sameSwitches(current.codexFeatures, seed.codexFeatures)
        : JSON.stringify(current[key]) === JSON.stringify(seed[key]);
    if (untouched) Object.assign(merged, { [key]: next[key] });
  };
  Object.keys(FIELD_HOMES).filter(isGeneralField).forEach(follow);
  return merged;
}

export const asNumber = (value: number | string): number | '' =>
  typeof value === 'number' ? value : '';

/** The port of the daemon's address, which an app address may not name; null for one with none. */
function daemonPortOf(url: string): number | null {
  try {
    const parsed = new URL(url);
    return parsed.port === '' ? null : Number(parsed.port);
  } catch {
    return null;
  }
}

/** Monospace for the typed value only; `ff` on an input would set its label in monospace too. */
export const MONO_INPUT = { input: { fontFamily: 'var(--mantine-font-family-monospace)' } };

/**
 * A page's typed settings, held as one set of values and saved by the page's bar as one patch of what
 * changed. Every page holds the full set but shows only its own fields; a field it does not show stays at
 * the project's value and adds nothing to the patch. The page counts as changed only while Save would
 * send something, so text that differs from the project by a trailing space is not an edit.
 */
export function useProjectFields(project: ProjectDto, shown: readonly (keyof GeneralValues)[]) {
  const patch = usePatchProject(project.id);
  const { connection } = useDaemon();
  const [values, setValues] = useState<GeneralValues>(() => generalValues(project));
  // The values the untouched fields were last seeded from; a field still equal to its seed follows the project.
  const [seed, setSeed] = useState<GeneralValues>(() => generalValues(project));
  const [seededFrom, setSeededFrom] = useState(project);
  if (seededFrom !== project) {
    const next = generalValues(project);
    setSeededFrom(project);
    setSeed(next);
    setValues((v) => reseed(v, seed, next));
  }
  const [errors, setErrors] = useState<GeneralErrors>({});
  const set = (change: Partial<GeneralValues>) => {
    setValues((v) => ({ ...v, ...change }));
  };

  const checked = checkGeneral(project, values, daemonPortOf(connection.url));
  // A value the checks refuse is an edit still waiting: Save then marks it.
  const dirty = checked.ok
    ? checked.patch !== null
    : JSON.stringify(values) !== JSON.stringify(generalValues(project));

  useJoinSaveBar({
    dirty,
    save: async () => {
      if (!checked.ok) {
        setErrors(checked.errors);
        return 'Fix the fields marked in red.';
      }
      setErrors({});
      if (checked.patch === null) return null;
      try {
        await patch.mutateAsync(checked.patch);
        return null;
      } catch (error) {
        return saveError(error);
      }
    },
    discard: () => {
      setValues(generalValues(project));
      setErrors({});
    },
  });

  // A field the page does not show can still fail a check; Save then needs to say where it is.
  const hiddenField = Object.keys(errors).find(
    (name): name is keyof GeneralValues => isGeneralField(name) && !shown.includes(name),
  );

  return { values, errors, hiddenField: hiddenField ?? null, set, dirty };
}
