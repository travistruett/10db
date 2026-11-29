import { Effort, Rigor, StepRole } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CELLS, FALLBACK_RUNG } from './playbook-defaults';
import { effortLevel } from './pools';
import { resolveSteps } from './playbook';

const none = { project: null, global: { rows: [], cells: [] } };
const stepsOf = (rigor: Rigor) => resolveSteps({ rigor, taskKinds: [], kinds: [], playbook: none });
const effortOf = (rigor: Rigor, role: StepRole) =>
  stepsOf(rigor).find((s) => s.role === role)?.effort ?? null;

describe('the playbook’s default effort', () => {
  it('floors Critical at medium to plan and build, and high to review', () => {
    for (const role of [StepRole.Plan, StepRole.Implement])
      expect(effortLevel(effortOf(Rigor.Critical, role) ?? Effort.Low)).toBeGreaterThanOrEqual(
        effortLevel(Effort.Medium),
      );
    for (const role of [StepRole.PlanReview, StepRole.Review])
      expect(effortLevel(effortOf(Rigor.Critical, role) ?? Effort.Low)).toBeGreaterThanOrEqual(
        effortLevel(Effort.High),
      );
  });

  it('fixes an effort on every cell and never above high, with or without scores', () => {
    for (const rigor of Object.values(Rigor))
      for (const role of Object.values(StepRole)) {
        const setting = DEFAULT_CELLS[rigor][role];
        if (setting === undefined) continue;
        const cell = setting.effort;
        const rung = FALLBACK_RUNG[rigor][role]?.effort ?? null;
        for (const effort of [cell, rung]) {
          expect(effort).not.toBeNull();
          expect(effortLevel(effort ?? Effort.Max)).toBeLessThanOrEqual(effortLevel(Effort.High));
        }
      }
  });
});
