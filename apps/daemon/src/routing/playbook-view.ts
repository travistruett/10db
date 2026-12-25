import {
  RIGORS,
  StepRole,
  type PlaybookCellDto,
  type PlaybookDto,
  type PlaybookRowDto,
  type PlaybookSource,
  type Rigor,
} from '@10db/contracts';
import { DEFAULT_CELLS, DEFAULT_PROCESS, DEFAULT_ROWS } from './playbook-defaults';
import { defaultReviewRounds, type PlaybookScopes } from './playbook';

const ROLES: readonly StepRole[] = Object.values(StepRole);

/** The scopes that can set a value, strongest first, each with the name the builder sees it under. */
function layers(playbook: PlaybookScopes) {
  return [
    ...(playbook.project === null ? [] : [{ source: 'project' as const, scope: playbook.project }]),
    { source: 'global' as const, scope: playbook.global },
  ];
}

/** The first non-null field a layer's row or cell sets, else the default's, with who set it. */
function pick<R, K extends keyof R, D>(
  field: K,
  found: readonly { readonly source: PlaybookSource; readonly record: R }[],
  fallback: D,
) {
  for (const { source, record } of found) {
    const value = record[field];
    if (value !== null) return { value, source };
  }
  return { value: fallback, source: 'default' as const };
}

/**
 * The playbook as one scope sees it: for each rigor the steps it runs and its process, and for each rigor and role its
 * cell, every value with the scope that set it (a project's own, else the global one, else 10db's default).
 * A cell is given for every role, empty where nothing names one, so a form can show a row's added step.
 */
export function playbookView(playbook: PlaybookScopes): PlaybookDto {
  const sources = layers(playbook);
  const rows = RIGORS.map((rigor: Rigor): PlaybookRowDto => {
    const found = sources.flatMap(({ source, scope }) =>
      scope.rows.filter((r) => r.rigor === rigor).map((record) => ({ source, record })),
    );
    const fallback = DEFAULT_PROCESS[rigor];
    const steps = pick('steps', found, DEFAULT_ROWS[rigor]);
    return {
      rigor,
      steps: { value: [...steps.value], source: steps.source },
      reviewRounds: pick('reviewRounds', found, defaultReviewRounds(rigor, playbook)),
      fixBy: pick('fixBy', found, fallback.fixBy),
      approvesPlan: pick('approvesPlan', found, fallback.approvesPlan),
      plansInBuild: pick('plansInBuild', found, fallback.plansInBuild),
      ships: pick('ships', found, fallback.ships),
    };
  });
  const cells = RIGORS.flatMap((rigor) =>
    ROLES.map((role): PlaybookCellDto => {
      const found = sources.flatMap(({ source, scope }) =>
        scope.cells
          .filter((c) => c.rigor === rigor && c.role === role)
          .map((record) => ({ source, record })),
      );
      const fallback = DEFAULT_CELLS[rigor][role];
      return {
        rigor,
        role,
        personaId: pick('personaId', found, fallback?.personaId ?? null),
        model: pick('model', found, fallback?.model ?? null),
        effort: pick('effort', found, fallback?.effort ?? null),
      };
    }),
  );
  return { rows, cells };
}
