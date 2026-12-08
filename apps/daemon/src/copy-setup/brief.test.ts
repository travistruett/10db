import { ClaimKind, HazardScope, JudgeKind, type HazardDef } from '@10db/contracts';
import { claimRequestsForTask } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { judgePreToolUse } from '../guard';
import { copySetupTask } from './brief';

const HAZARDS: HazardDef[] = [
  { name: 'migrations', globs: ['db/**'], commands: ['make migrate'], scope: HazardScope.Project },
  { name: 'deps', globs: ['package.json'], commands: ['pnpm add'], scope: HazardScope.Copy },
];

describe('copySetupTask claims', () => {
  it('starts holding the project-scoped hazards so the guard lets its start script run them', () => {
    const task = copySetupTask({
      project: {
        name: 'Ampsio',
        areas: [{ name: 'repo', globs: ['**'], catchAll: true }],
        hazards: HAZARDS,
        copyTeardownCommand: null,
        appUrl: null,
        copyAppCommand: null,
        devLoginCommand: null,
        copyDevLoginCommand: null,
      },
      port: 4000,
      failure: null,
    });
    if (task === null) throw new Error('no task');
    const claims = claimRequestsForTask(task, { hazards: HAZARDS });
    expect(claims).toContainEqual({ kind: ClaimKind.Hazard, name: 'migrations' });
    // A copy-scoped hazard protects nothing in a restored copy, so the lane does not wait on it.
    expect(claims.some((c) => c.name === 'deps')).toBe(false);
    const verdict = judgePreToolUse({
      judge: JudgeKind.Rules,
      coveredByAllowRule: false,
      readOnly: false,
      toolName: 'Bash',
      toolInput: { command: 'PORT=$PORT make migrate' },
      repoPath: '/tmp/copy-start-brief-test',
      areas: [{ name: 'repo', globs: ['**'] }],
      hazards: HAZARDS.filter((h) => h.scope === HazardScope.Project),
      claims,
      protectedPaths: [],
    });
    expect(verdict.decision).toBe('allow');
  });
});
