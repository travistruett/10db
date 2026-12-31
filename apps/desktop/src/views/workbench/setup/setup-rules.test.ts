import {
  AreaRole,
  SettingField,
  withoutPages,
  setupAreasProblem,
  type AreaDef,
  type WorkbenchSetupDto,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  addPages,
  dismissPagePatch,
  areasChanged,
  leftOutAfter,
  newPagesOf,
  relabelOf,
  setUpCount,
  settledSetup,
  setupPatch,
} from './setup-rules';

const CURRENT: AreaDef[] = [
  { name: 'repo', globs: ['**'] },
  { name: 'backend', globs: ['api/**'] },
];
const PROPOSED: AreaDef[] = [
  { name: 'repo', globs: ['**'] },
  { name: 'board', globs: ['src/views/board/**'], role: AreaRole.Page, route: '/board' },
  { name: 'inbox', globs: ['app/inbox/**'], role: AreaRole.Page, route: '/inbox' },
  { name: 'ui-shared', globs: ['src/**'], role: AreaRole.Shared },
  { name: 'backend', globs: ['api/**'] },
];
const SETUP: WorkbenchSetupDto = {
  revision: 'a'.repeat(64),
  current: { areas: CURRENT, leftOutPages: [] },
  areas: {
    proposed: PROPOSED,
    kept: [{ name: 'repo', reason: 'kept: 2 open tasks name it' }],
    pages: [
      { name: 'board', route: '/board', folders: ['src/views/board/'] },
      { name: 'inbox', route: '/inbox', folders: ['app/inbox/'] },
    ],
    skipped: [],
    splits: [],
  },
  settings: [
    { field: SettingField.AppUrl, value: 'http://localhost:1420', source: 'from tauri.conf.json' },
  ],
};

describe('setupPatch', () => {
  it.each([
    {
      name: 'everything ticked saves the proposed list and the setting',
      unticked: [],
      settings: { appUrl: 'http://localhost:1420' },
      patch: { areas: PROPOSED, appUrl: 'http://localhost:1420' },
    },
    {
      name: 'an unticked page is folded back into the shared area that holds its files',
      unticked: ['board'],
      settings: {},
      patch: { areas: PROPOSED.filter((a) => a.name !== 'board'), leftOutPages: ['board'] },
    },
    {
      name: 'an unticked page no shared area holds stays an area with no role',
      unticked: ['inbox'],
      settings: {},
      patch: {
        areas: PROPOSED.map((a) =>
          a.name === 'inbox' ? { name: 'inbox', globs: ['app/inbox/**'] } : a,
        ),
        leftOutPages: ['inbox'],
      },
    },
  ])('$name', ({ unticked, settings, patch }) => {
    expect(setupPatch(SETUP, CURRENT, unticked, settings)).toEqual({
      ...patch,
      workbenchRevision: SETUP.revision,
    });
  });

  it('puts a kept area that became a page back exactly when that page is unticked', () => {
    const was: AreaDef = { name: 'board', globs: ['src/views/board/**', 'docs/board.md'] };
    const kept = {
      ...SETUP,
      areas: {
        ...SETUP.areas,
        pages: SETUP.areas.pages.map((p) => (p.name === 'board' ? { ...p, was } : p)),
      },
    };
    expect(setupPatch(kept, CURRENT, ['board'], {})?.areas).toEqual(
      PROPOSED.map((a) => (a.name === 'board' ? was : a)),
    );
  });

  it('leaves the areas out when the rebuild is not ticked, unless a split is', () => {
    expect(setupPatch(SETUP, CURRENT, [], { appUrl: 'http://localhost:1420' }, false)).toEqual({
      appUrl: 'http://localhost:1420',
      workbenchRevision: SETUP.revision,
    });
    expect(setupPatch(SETUP, CURRENT, [], {}, false)).toBeNull();
    // A split always travels with the open tasks' retag, so none is left on the narrowed name.
    const split = {
      ...SETUP,
      areas: {
        ...SETUP.areas,
        splits: [
          {
            from: 'repo',
            into: [
              { name: 'repo', globs: ['*'] },
              { name: 'billing', globs: ['billing/**'] },
            ],
            was: { name: 'repo', globs: ['**'] },
            tasks: 2,
          },
        ],
      },
    };
    expect(setupPatch(split, CURRENT, [], {}, false)).toMatchObject({
      areas: [
        { name: 'repo', globs: ['*'] },
        { name: 'billing', globs: ['billing/**'] },
        ...CURRENT.slice(1),
      ],
      areaSplits: [{ from: 'repo', into: ['repo', 'billing'] }],
    });
    expect(setupPatch(split, CURRENT, ['repo'], {}, false)).toEqual({
      leftOutPages: ['repo'],
      workbenchRevision: SETUP.revision,
    });
  });

  it('leaves the areas out when the result is the list the project has', () => {
    const same = { ...SETUP, areas: { ...SETUP.areas, proposed: CURRENT, pages: [] } };
    expect(setupPatch(same, CURRENT, [], { appUrl: 'http://localhost:1420' })).toEqual({
      appUrl: 'http://localhost:1420',
      workbenchRevision: SETUP.revision,
    });
    expect(setupPatch(same, CURRENT, [], {})).toBeNull();
  });
});

describe('areasChanged and suggestionCount', () => {
  it('counts the page and setting rows, and sees a list that differs only in order as the same', () => {
    expect(areasChanged(PROPOSED, CURRENT)).toBe(true);
    expect(areasChanged([...CURRENT].reverse(), CURRENT)).toBe(false);
  });
});

describe('setUpCount and newPagesOf', () => {
  const SPLIT = {
    from: 'backend',
    into: [
      { name: 'backend', globs: ['api/*'] },
      { name: 'billing', globs: ['api/billing/**'] },
    ],
    was: { name: 'backend', globs: ['api/**'] },
    tasks: 2,
  };
  it.each<{ name: string; setup: WorkbenchSetupDto; leftOut: string[]; count: number }>([
    { name: 'two new pages and a setting', setup: SETUP, leftOut: [], count: 3 },
    { name: 'a page left out is not counted', setup: SETUP, leftOut: ['inbox'], count: 2 },
    {
      name: 'every page left out leaves the settings',
      setup: SETUP,
      leftOut: ['board', 'inbox'],
      count: 1,
    },
    {
      name: 'a name that is no new page changes nothing',
      setup: SETUP,
      leftOut: ['gone'],
      count: 3,
    },
    {
      name: 'a split is counted until it is left out',
      setup: { ...SETUP, areas: { ...SETUP.areas, splits: [SPLIT] } },
      leftOut: ['backend'],
      count: 3,
    },
    {
      name: 'nothing found counts nothing',
      setup: { ...SETUP, settings: [], areas: { ...SETUP.areas, pages: [] } },
      leftOut: [],
      count: 0,
    },
  ])('$name', ({ setup, leftOut, count }) => {
    expect(setUpCount(setup, leftOut)).toBe(count);
    expect(newPagesOf(setup, leftOut).length).toBe(count - setup.settings.length);
  });
});

describe('leftOutAfter and what Apply sends of it', () => {
  it.each<{ name: string; leftOut: string[]; unticked: string[]; after: string[] }>([
    { name: 'an unticked page is added', leftOut: [], unticked: ['inbox'], after: ['inbox'] },
    {
      name: 'a ticked page that was left out is removed',
      leftOut: ['inbox'],
      unticked: [],
      after: [],
    },
    {
      name: 'a page left out and left unticked stays once',
      leftOut: ['inbox'],
      unticked: ['inbox'],
      after: ['inbox'],
    },
    {
      name: 'a name no longer found stays',
      leftOut: ['gone'],
      unticked: ['board'],
      after: ['gone', 'board'],
    },
  ])('$name', ({ leftOut, unticked, after }) => {
    expect(leftOutAfter(SETUP, leftOut, unticked)).toEqual(after);
  });

  it('sends the left-out pages with the areas, only when they change', () => {
    expect(setupPatch(SETUP, CURRENT, ['inbox'], {}, true, [])?.leftOutPages).toEqual(['inbox']);
    expect(setupPatch(SETUP, CURRENT, [], {}, true, ['inbox'])?.leftOutPages).toEqual([]);
    expect(setupPatch(SETUP, CURRENT, ['inbox'], {}, true, ['inbox'])).not.toHaveProperty(
      'leftOutPages',
    );
    // Leaving a page out never needs the rebuild: with it unticked only the list is sent.
    expect(setupPatch(SETUP, CURRENT, ['inbox'], {}, false, [])).toEqual({
      leftOutPages: ['inbox'],
      workbenchRevision: SETUP.revision,
    });
    expect(setupPatch(SETUP, CURRENT, [], {}, false, [])).toBeNull();
    // Taking a page off the list does: only the rebuild makes it.
    expect(setupPatch(SETUP, CURRENT, [], {}, false, ['inbox'])).toBeNull();
  });
});

describe('a label difference', () => {
  it('is a change, so a label-only rebuild is offered and sent', () => {
    const labelled = PROPOSED.map((a) => (a.name === 'board' ? { ...a, label: 'Work' } : a));
    expect(areasChanged(labelled, PROPOSED)).toBe(true);
    expect(areasChanged(PROPOSED, PROPOSED)).toBe(false);
    const setup = { ...SETUP, areas: { ...SETUP.areas, proposed: labelled, pages: [] } };
    expect(setupPatch(setup, PROPOSED, [], {})?.areas).toEqual(labelled);
  });

  it('is offered alone only when labels are all that would change, past the pages left out', () => {
    const had = PROPOSED.filter((a) => a.name !== 'inbox');
    const labelled = PROPOSED.map((a) => (a.name === 'board' ? { ...a, label: 'Work' } : a));
    const inbox = SETUP.areas.pages.filter((p) => p.name === 'inbox');
    const setup = { ...SETUP, areas: { ...SETUP.areas, proposed: labelled, pages: inbox } };
    // The rename alone is saved: the page left out stays out.
    expect(relabelOf(setup, had, ['inbox'])).toEqual(labelled.filter((a) => a.name !== 'inbox'));
    // A page unticked in setup was saved folded into a plain area, which stays as it is.
    const folded = withoutPages(PROPOSED, ['inbox'], inbox);
    expect(relabelOf(setup, folded, ['inbox'])).toEqual(withoutPages(labelled, ['inbox'], inbox));
    // A page still to be added, a changed path, or no new label is no rename.
    expect(relabelOf(setup, had, [])).toBeNull();
    const moved = had.map((a) => (a.name === 'backend' ? { ...a, globs: ['server/**'] } : a));
    expect(relabelOf(setup, moved, ['inbox'])).toBeNull();
    expect(relabelOf({ ...SETUP, areas: { ...SETUP.areas, pages: [] } }, PROPOSED, [])).toBeNull();
  });
});

describe('settledSetup', () => {
  it('drops the pages an Apply made or left out at once, and keeps one only a non-page area shares a name with', () => {
    const made = settledSetup(SETUP, {
      areas: [...CURRENT, ...PROPOSED.filter((area) => area.name === 'board')],
      leftOutPages: ['inbox'],
    });
    expect(made.areas.pages).toEqual([]);
    const notMade = settledSetup(SETUP, {
      areas: [...CURRENT, { name: 'board', globs: ['src/views/board/**'] }],
      leftOutPages: [],
    });
    expect(notMade.areas.pages.map((page) => page.name)).toEqual(['board', 'inbox']);
  });
});

describe('addPages', () => {
  it('keeps the current areas and adds only the named page', () => {
    const { patch } = addPages(SETUP, CURRENT, ['board']);
    expect(patch).toEqual({ areas: [...CURRENT, PROPOSED[1]], workbenchRevision: SETUP.revision });
    expect(dismissPagePatch(SETUP, 'inbox')).toEqual({
      leftOutPages: ['inbox'],
      workbenchRevision: SETUP.revision,
    });
  });

  it('sends nothing when the page is already an area as proposed', () => {
    expect(addPages(SETUP, [...CURRENT, ...PROPOSED.slice(1, 2)], ['board']).patch).toBeNull();
  });

  it('adds screens found inside a page of the project, and takes no other page’s files', () => {
    const page = (name: string, ...globs: string[]): AreaDef => ({
      name,
      globs,
      role: AreaRole.Page,
    });
    const settings = page('settings', 'app/(app)/settings/**', 'src/settings/**');
    const people = page('people', 'app/people/**', 'src/people/**');
    const form = page('form', 'app/changes/form.tsx');
    const current = [...CURRENT, settings, people, form];
    const users = page('users', 'app/(app)/settings/users/**', 'src/people/list.tsx');
    const roles = page('roles', 'app/(app)/settings/roles/**', 'src/settings/roles.tsx');
    const changes = page('changes', 'app/changes/**');
    const setup = {
      ...SETUP,
      areas: { ...SETUP.areas, proposed: [...CURRENT, users, roles, changes] },
    };
    const added = addPages(setup, current, ['users', 'roles', 'changes']);
    expect(added.patch?.areas).toEqual([
      ...CURRENT,
      { ...settings, role: AreaRole.Shared },
      people,
      form,
      { ...users, globs: ['app/(app)/settings/users/**'] },
      roles,
    ]);
    expect(setupAreasProblem(added.patch?.areas ?? [], [])).toBeNull();
    expect(added.folded).toEqual([settings]);
    expect(added.refused).toEqual([{ page: changes, holder: form }]);

    // A parent with a screen of its own stays a page, on that screen, with its address and label.
    const own = { ...settings, route: '/settings', label: 'Account' };
    const narrowed = { ...own, globs: ['app/(app)/settings/page.tsx', 'src/people/me.tsx'] };
    const routed = { ...setup, areas: { ...setup.areas, proposed: [...CURRENT, narrowed, users] } };
    const beside = addPages(routed, [own, people], ['users']);
    expect(beside.patch?.areas).toEqual([
      { ...own, globs: ['app/(app)/settings/page.tsx'] },
      people,
      { ...users, globs: ['app/(app)/settings/users/**'] },
    ]);
    expect(beside.folded).toEqual([]);
    expect(addPages(setup, [own], ['users']).refused).toEqual([{ page: users, holder: own }]);
  });
});
