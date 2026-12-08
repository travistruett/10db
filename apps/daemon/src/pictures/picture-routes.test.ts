import { AppUrl, AreaRole } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { pictureRoutes } from './picture-routes.js';

const PROJECT = {
  appUrl: AppUrl.parse('http://localhost:8800'),
  screens: { viewports: [{ width: 1440, height: 900 }], themes: ['default' as const] },
  areas: [
    { name: 'accounts', role: AreaRole.Page, route: '/accounts', globs: ['web/app/accounts/**'] },
    { name: 'people', role: AreaRole.Page, route: '/people', globs: ['web/app/people/**'] },
    { name: 'src', role: AreaRole.Shared, globs: ['web/src/**'] },
    { name: 'api', globs: ['api/**'] },
  ],
};

const routes = (areas: string[], reported: string[], changed?: readonly string[] | null) =>
  pictureRoutes(PROJECT, { areas }, reported, changed).map((t) => t.route);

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
      ['web/src/targets.tsx', 'api/views.py'],
      ['/accounts'],
    ],
    [
      'a reported route stands in for the fallback',
      ['accounts'],
      ['/people'],
      ['web/src/targets.tsx'],
      ['/people'],
    ],
    ['nothing named, nothing found', ['src'], [], ['web/src/targets.tsx'], []],
    ['no changed file', ['accounts'], [], [], []],
    ['files unknown', ['accounts'], ['/people'], null, ['/people']],
  ] as const)('%s', (_name, areas, reported, changed, expected) => {
    expect(routes([...areas], [...reported], changed)).toEqual(expected);
  });
});
