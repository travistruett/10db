import { AreaRole, pageLabel, type AreaDef } from '@10db/contracts';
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

  it('keeps a routeless page that holds its own route folder and the code it imports', () => {
    const files = ['app/(product)/people/[id]/page.tsx', 'components/person-card.tsx'];
    const routeGlobs = treeGlobs('app/(product)/people', files);
    const people: AreaDef = {
      name: 'people',
      globs: [...routeGlobs, 'components/person-card.tsx'],
      role: AreaRole.Page,
      label: 'People',
    };
    const { proposed, kept, pages } = rebuildAreas({
      files,
      existing: [people],
      hazards: [],
      keep: new Map([['people', 'kept: 1 open task names it']]),
      others: [],
      pages: [{ name: 'people', routeGlobs, takenGlobs: ['components/person-card.tsx'] }],
      skipped: [],
    });

    expect(proposed).toEqual([people]);
    expect(kept).toEqual([{ name: 'people', reason: 'kept: 1 open task names it' }]);
    expect(pages).toEqual([]);
  });

  it('gives kept pages readable labels and no two pages the same one', () => {
    const page = (name: string, route: string, label?: string): PlannedPage => ({
      ...planned(name, route),
      ...(label === undefined ? {} : { label }),
    });
    const { proposed } = rebuildAreas({
      files: FILES,
      existing: [
        { name: 'my-settings', globs: globsOf('app/my-settings'), role: AreaRole.Page },
        { name: 'hub', globs: globsOf('app/hub'), role: AreaRole.Page },
        { name: 'billing', globs: globsOf('app/billing'), role: AreaRole.Page, label: 'Money' },
        // Not found again: it stays when only the new pages are added.
        { name: 'handbook', globs: ['docs/**'], role: AreaRole.Page, label: 'Docs' },
      ],
      hazards: [],
      keep: new Map(['my-settings', 'hub'].map((name) => [name, 'kept: 1 open task names it'])),
      others: [],
      pages: [
        page('my-settings', '/app/my-settings'),
        page('billing', '/app/billing'),
        // Left out for sharing the kept `hub`'s files, so its label is free.
        { ...page('stats', '/stats', 'Reports'), routeGlobs: globsOf('app/hub/stats') },
        page('reports', '/app/reports', 'Reports'),
        page('payments', '/payments', 'Money'),
        page('manual', '/manual', 'Docs'),
      ],
      skipped: [],
    });

    expect(proposed.map((a) => [a.name, pageLabel(a)])).toEqual([
      ['my-settings', 'My Settings'],
      ['hub', 'Hub'],
      ['billing', 'Money'],
      ['reports', 'Reports'],
      ['payments', 'Money · /payments'],
      ['manual', 'Docs · /manual'],
    ]);
  });
});
