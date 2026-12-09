import { OnboardingState, ProjectFileActions, ProjectId, type ProjectDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { workItOutGate } from './work-it-out-gate';

const projectId = ProjectId.parse('prj_01900000-0000-7000-8000-000000000001');
const draft: ProjectFileActions = ProjectFileActions.parse({});
// The gate reads only the project's id and whether its base file is usable.
const file = { problem: null } as unknown as NonNullable<ProjectDto['repoFile']>;

function gate(options: {
  state?: OnboardingState;
  draft?: ProjectFileActions | null;
  workedOut?: boolean;
  hasFile?: boolean;
}) {
  return workItOutGate(
    {
      get: () => (options.state === undefined ? null : { state: options.state }),
      isWorkedOut: () => options.workedOut ?? false,
      passDraft: () => options.draft ?? null,
    },
    { id: projectId, repoFile: options.hasFile === true ? file : undefined },
  );
}

describe('what a pass does about an app that is not worked out', () => {
  it('follows the rule order: no app, draft, a commit to wait for, a run to wait for, start', () => {
    expect(gate({ state: OnboardingState.NoApp, draft })).toEqual({ kind: 'no_app' });
    expect(gate({ state: OnboardingState.Proved, draft, workedOut: true })).toEqual({
      kind: 'draft',
      file: draft,
    });
    expect(gate({ state: OnboardingState.Proved, workedOut: true })).toEqual({
      kind: 'wait',
      run: false,
    });
    expect(gate({ state: OnboardingState.Committed, workedOut: true })).toEqual({
      kind: 'wait',
      run: false,
    });
    expect(gate({ state: OnboardingState.Proved, workedOut: true, hasFile: true })).toEqual({
      kind: 'start',
    });
    expect(gate({ state: OnboardingState.Failed })).toEqual({ kind: 'wait', run: true });
    expect(gate({})).toEqual({ kind: 'wait', run: true });
    expect(gate({ workedOut: true })).toEqual({ kind: 'start' });
  });
});
