import {
  Effort,
  ModelTier,
  Rigor,
  StepRole,
  type ModelProfileDto,
  type ModelSetting,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CELLS, FALLBACK_RUNG } from './playbook-defaults';
import { planSteps } from './plan-steps';
import { effortLevel } from './pools';
import { resolveSteps } from './playbook';
import { escalateStep } from './router';
import { label, unscoredCatalogue } from './test-catalogue';

const none = { project: null, global: { rows: [], cells: [] } };
const stepsOf = (rigor: Rigor) => resolveSteps({ rigor, taskKinds: [], kinds: [], playbook: none });
const effortOf = (rigor: Rigor, role: StepRole) =>
  stepsOf(rigor).find((s) => s.role === role)?.effort ?? null;

/** Every profile scored, with the score given by its index in the list: the scores never decide a default. */
const scored = (profiles: ModelProfileDto[], score: (i: number) => number): ModelProfileDto[] =>
  profiles.map((p, i) => ({ ...p, scores: { intelligence: score(i) }, costPerTaskUsd: 1 + i }));

/** A maker with a model in every tier, as Claude's are: Haiku, Sonnet, Opus, Fable. */
const fourTiers = () => unscoredCatalogue({}, ['small', 'mid', 'big', 'apex']);
/** A maker with no Capable model, as Codex's are. */
const noCapable = () => unscoredCatalogue({}, ['small', 'mid', 'apex']);

const picks = (
  rigor: Rigor,
  profiles: readonly ModelProfileDto[],
  modelSetting: ModelSetting | null = null,
) =>
  Object.fromEntries(
    planSteps({
      rigor,
      task: { modelSetting, effortPin: null },
      taskKinds: [],
      kinds: [],
      playbook: none,
      project: { budgetCeiling: null },
      personas: [],
      profiles,
      tierOverrides: {},
    }).steps.map((s) => [s.role, s]),
  );

const labels = (rigor: Rigor, profiles: readonly ModelProfileDto[]) =>
  Object.fromEntries(
    Object.entries(picks(rigor, profiles)).map(([role, s]) => [role, label(s)] as const),
  );

describe('the playbook’s default picks', () => {
  it('run each cell on its tier at its effort, whatever the scores say', () => {
    const expected = {
      [Rigor.Light]: { implement: 'mid@high' },
      [Rigor.Standard]: { implement: 'mid@high', review: 'mid@high' },
      [Rigor.Careful]: { plan: 'mid@high', implement: 'mid@high', review: 'big@medium' },
      [Rigor.Critical]: {
        plan: 'big@medium',
        plan_review: 'apex@high',
        implement: 'big@medium',
        review: 'apex@high',
        qa: 'mid@high',
      },
    };
    for (const profiles of [
      fourTiers(),
      scored(fourTiers(), (i) => i),
      scored(fourTiers(), (i) => 100 - i),
    ])
      for (const rigor of Object.values(Rigor))
        expect(labels(rigor, profiles)).toEqual(expected[rigor]);
    const standard = picks(
      Rigor.Standard,
      scored(fourTiers(), (i) => i),
    )[StepRole.Implement];
    expect(standard?.reason).toContain('balanced tier at high effort');
    expect(standard?.reason).not.toContain('intelligence');
  });

  it('take the top model of the next tier down where the account lacks the tier', () => {
    expect(labels(Rigor.Careful, noCapable())).toEqual({
      plan: 'mid@high',
      implement: 'mid@high',
      review: 'mid@medium',
    });
    expect(labels(Rigor.Critical, noCapable())).toMatchObject({
      plan: 'mid@medium',
      plan_review: 'apex@high',
    });
  });

  it('climb Balanced high, then Capable medium, high and xhigh, then Frontier on a retry', () => {
    const climb = (profiles: ModelProfileDto[], chosen: ModelSetting | null = null): string[] => {
      let step = picks(
        Rigor.Standard,
        scored(profiles, (i) => i),
        chosen,
      )[StepRole.Implement];
      const seen: string[] = [];
      while (step) {
        seen.push(label(step));
        const next = escalateStep(step, {
          budgetCeiling: null,
          profiles: scored(profiles, (i) => i),
          why: 'the gate failed',
        });
        step = next.escalated ? next.step : undefined;
      }
      return seen;
    };
    expect(climb(fourTiers())).toEqual([
      'mid@high',
      'big@medium',
      'big@high',
      'big@xhigh',
      'apex@high',
      'apex@xhigh',
      'apex@max',
    ]);
    expect(climb(noCapable())).toEqual([
      'mid@high',
      'mid@xhigh',
      'apex@high',
      'apex@xhigh',
      'apex@max',
    ]);
    // A model the task names is the builder's choice: a retry never leaves it. A tier the task names still climbs.
    expect(climb(fourTiers(), { kind: 'model', model: 'mid' })).toHaveLength(1);
    expect(climb(fourTiers(), { kind: 'tier', tier: ModelTier.Balanced }).length).toBeGreaterThan(
      1,
    );
  });
});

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
