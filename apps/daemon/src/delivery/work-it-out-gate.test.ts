import { CopyProfile, OnboardingState, ProjectFileActions, ProjectId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { workItOutGate } from './work-it-out-gate';

const projectId = ProjectId.parse('prj_01900000-0000-7000-8000-000000000001');
const draft: ProjectFileActions = ProjectFileActions.parse({});

function gate(options: {
  state?: OnboardingState;
  draft?: ProjectFileActions | null;
  workedOut?: boolean;
  hasFile?: boolean;
  copy?: CopyProfile;
  command?: string;
}) {
  return workItOutGate(
    {
      get: () => (options.state === undefined ? null : { state: options.state, profile: null }),
      isWorkedOut: () => options.workedOut ?? false,
      passDraft: () => options.draft ?? null,
    },
    {
      id: projectId,
      repoFile:
        options.hasFile === true || options.copy
          ? { problem: null, copy: options.copy ?? null }
          : undefined,
      previewCommand: null,
      appStartCommand: options.command ?? null,
    },
  );
}

describe('what a pass does about an app that is not worked out', () => {
  it('follows the rule order: no app, draft, a commit to wait for, a run to wait for, start', () => {
    expect(gate({ state: OnboardingState.NoApp, draft })).toEqual({ kind: 'no_app' });
    const copy = CopyProfile.parse({
      compose: { files: ['compose.yml'], web: { service: 'web', port: 3000 } },
      teardown: { name: 'Stop', command: 'make down' },
    });
    expect(gate({ state: OnboardingState.NoApp, copy })).toEqual({ kind: 'start' });
    // A start command the builder named after the run found no app starts as before.
    expect(gate({ state: OnboardingState.NoApp, command: 'make up' })).toEqual({ kind: 'start' });
    expect(gate({ state: OnboardingState.Proved, draft, workedOut: true })).toEqual({
      kind: 'draft',
      file: draft,
      profile: null,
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
