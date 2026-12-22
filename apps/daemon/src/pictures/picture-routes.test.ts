import { AppUrl, AreaRole } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { pictureRoutes } from './picture-routes.js';

/** Ten more page areas, for a change that touches every page. */
const MANY = Array.from({ length: 10 }, (_, i) => ({
  name: `p${String(i)}`,
  role: AreaRole.Page,
  route: `/p${String(i)}`,
  globs: [`web/app/p${String(i)}/**`],
}));

const PROJECT = {
  appUrl: AppUrl.parse('http://localhost:8800'),
  screens: { viewports: [{ width: 1440, height: 900 }], themes: ['default' as const] },
  areas: [
    { name: 'accounts', role: AreaRole.Page, route: '/accounts', globs: ['web/app/accounts/**'] },
    { name: 'people', role: AreaRole.Page, route: '/people', globs: ['web/app/people/**'] },
    ...MANY,
    { name: 'src', role: AreaRole.Shared, globs: ['web/src/**'] },
    { name: 'api', globs: ['api/**'] },
  ],
};

const routes = (areas: string[], reported: string[], changed?: readonly string[] | null) =>
  pictureRoutes(PROJECT, { areas }, reported, changed).map((t) => t.route);

const EVERY_PAGE = MANY.map((a) => `web/app/${a.name}/page.tsx`);
const SHARED = ['web/src/targets.tsx'];

describe('pictureRoutes', () => {
  it.each([
    ['a before takes the named pages', ['accounts', 'api'], [], undefined, ['/accounts']],
    ['a changed page file', ['accounts'], [], ['web/app/accounts/page.tsx'], ['/accounts']],
    ['a page the task does not name', ['src'], [], ['web/app/people/page.tsx'], ['/people']],
    [
      'only the changed page of two named',
      ['accounts', 'people'],
      [],
      ['web/app/people/x.tsx'],
      ['/people'],
    ],
    [
      'shared code falls back to the named page',
      ['accounts', 'api'],
      [],
      [...SHARED, 'api/views.py'],
      ['/accounts'],
    ],
    [
      'the fallback keeps the order the task names its pages in',
      ['people', 'accounts'],
      [],
      SHARED,
      ['/people', '/accounts'],
    ],
    [
      'a reported route adds to the fallback',
      ['accounts'],
      ['/people'],
      SHARED,
      ['/accounts', '/people'],
    ],
    ['nothing named, nothing found', ['src'], [], SHARED, []],
    [
      'only tests, docs and CI files changed',
      ['accounts'],
      [],
      [
        'web/src/a.test.tsx',
        'web/app/people/account.test.tsx',
        'api/tests/test_schema_typeids.py',
        'web/app/people/tests/conftest.py',
        'web/app/people/tests/fixtures.py',
        'README.md',
        '.github/ci.yml',
      ],
      [],
    ],
    ['no changed file', ['accounts'], [], [], []],
    ['files unknown', ['accounts'], ['/people'], null, ['/people']],
    [
      'a change across every page is capped, the named page and the reported route kept',
      ['p9'],
      ['/people'],
      EVERY_PAGE,
      ['/p9', '/p0', '/p1', '/p2', '/p3', '/p4', '/p5', '/people'],
    ],
  ] as const)('%s', (_name, areas, reported, changed, expected) => {
    expect(routes([...areas], [...reported], changed)).toEqual(expected);
  });
});
