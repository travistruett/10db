import { AreaRole, type AreaDef } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { treeGlobs } from './area-candidates';
import { rebuildAreas, type PlannedPage } from './rebuild-areas';

const FILES = ['decisions', 'knowledge', 'memos'].map((s) => `app/(product)/app/${s}/page.tsx`);

const globsOf = (folder: string) => treeGlobs(`app/(product)/${folder}`, FILES);

const planned = (name: string, route?: string): PlannedPage => ({
  name,
  routeGlobs: globsOf(`app/${name}`),
  takenGlobs: [],
  ...(route === undefined ? {} : { route }),
});

describe('rebuildAreas', () => {
  it('splits a kept routeless page into its screens without taking a file from it', () => {
    const app: AreaDef = { name: 'app', globs: globsOf('app'), role: AreaRole.Page, label: 'App' };
    const { proposed, kept } = rebuildAreas({
      files: FILES,
      // The builder gave `memos` its address by hand.
      existing: [
        app,
        { name: 'memos', globs: ['docs/**'], role: AreaRole.Page, route: '/app/acme/memos' },
      ],
      hazards: [],
      keep: new Map([['app', 'kept: 1 open task names it']]),
      others: [],
      pages: [
        planned('decisions', '/app/decisions'),
        planned('knowledge', '/app/knowledge'),
        planned('memos'),
      ],
      skipped: [],
    });

    expect(proposed.map((a) => [a.name, a.role, a.route ?? null])).toEqual([
      ['app', AreaRole.Shared, null],
      ['decisions', AreaRole.Page, '/app/decisions'],
      ['knowledge', AreaRole.Page, '/app/knowledge'],
      ['memos', AreaRole.Page, '/app/acme/memos'],
    ]);
    expect(proposed[0]).toEqual({ name: 'app', globs: app.globs, role: AreaRole.Shared });
    expect(kept).toEqual([
      {
        name: 'app',
        reason:
          'kept: 1 open task names it; its screens are pages of their own now, so it is shared code',
      },
    ]);
  });
});
