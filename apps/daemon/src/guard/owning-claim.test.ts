import { ClaimKind } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { holdsOwner, owningClaim } from './owning-claim';

const project = {
  areas: [
    { name: 'src', globs: ['src/**'] },
    { name: 'home', globs: ['src/home/**'] },
    { name: 'rest', globs: ['**'], catchAll: true },
  ],
  hazards: [
    { name: 'migrations', globs: ['db/migrations/**'], commands: [] },
    { name: 'schema', globs: ['db/**'], commands: [] },
  ],
};

describe('owningClaim', () => {
  it('gives every path one owner: its hazards, else the first matching area, else the catch-all', () => {
    expect(owningClaim('db/migrations/001.sql', project)).toEqual({
      kind: 'hazards',
      names: ['migrations', 'schema'],
    });
    expect(owningClaim('src/home/page.ts', project)).toEqual({ kind: 'area', name: 'src' });
    expect(owningClaim('README.md', project)).toEqual({ kind: 'area', name: 'rest' });
    expect(owningClaim('.git/config', project)).toEqual({ kind: 'none' });
  });

  it('holds a path only through its owner: the later area is not enough, every hazard is needed', () => {
    const area = (name: string) => ({ kind: ClaimKind.Area, name });
    const hazard = (name: string) => ({ kind: ClaimKind.Hazard, name });
    expect(holdsOwner('src/home/page.ts', project, [area('home')])).toBe(false);
    expect(holdsOwner('src/home/page.ts', project, [area('src')])).toBe(true);
    expect(holdsOwner('db/migrations/001.sql', project, [hazard('migrations')])).toBe(false);
    expect(
      holdsOwner('db/migrations/001.sql', project, [hazard('migrations'), hazard('schema')]),
    ).toBe(true);
  });
});
