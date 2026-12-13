import { describe, expect, it } from 'vitest';
import { AppUrl } from './app-url';
import { judgePageRoute } from './page-routes';

const APP = AppUrl.parse('http://localhost:3000');
const ROUTES = ['/accounts', '/accounts/[id]?tab=documents', '/a/[id]', '/a/new'];

const NOT_ON_APP = /^Not a path on the app/;
const NOT_A_PAGE = /^This is not a page area's route/;

describe('judgePageRoute', () => {
  it.each([
    ['/accounts', '/accounts', '/accounts'],
    ['/accounts/42', '/accounts/42?tab=documents', '/accounts/[id]?tab=documents'],
    ['/accounts/42?tab=other', '/accounts/42?tab=documents', '/accounts/[id]?tab=documents'],
    // `new` is another page's literal segment, so it is that page and never `[id]`'s value.
    ['/a/new', '/a/new', '/a/new'],
  ])('%s loads %s, of the page at %s', (route, page, areaRoute) => {
    expect(judgePageRoute(APP, ROUTES, route)).toEqual({ page, areaRoute });
  });

  it.each([
    ['/accounts/[id]', /^Name the route with its parameter filled in/],
    ['/admin', NOT_A_PAGE],
    ['https://other.example/accounts', NOT_ON_APP],
    ['//other.example/x', NOT_ON_APP],
  ])('refuses %s', (route, reason) => {
    expect(judgePageRoute(APP, ROUTES, route)).toHaveProperty(
      'refusal',
      expect.stringMatching(reason),
    );
  });

  it('refuses every route of a project with no app address', () => {
    expect(judgePageRoute(null, ROUTES, '/accounts')).toEqual({
      refusal: 'This project has no app address, so 10db takes no pictures of it.',
    });
  });
});
