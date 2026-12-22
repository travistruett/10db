import { describe, expect, it } from 'vitest';
import { AppUrl } from './app-url';
import { isUnshownFile, judgePageRoute } from './page-routes';

const APP = AppUrl.parse('http://localhost:3000');
const ROUTES = ['/accounts', '/accounts/[id]?tab=documents', '/a/[id]', '/a/new'];

const NOT_ON_APP = /^Not a path on the app/;
const NOT_A_PAGE = /^This is not a page area's route/;

// Value: protects=a change to tests alone posts no page's pictures, and a page's own file always counts;
// fails_when=a test layout is taken for a page, or a page for a test; why_new=escaped bug: a CI repair of one
// Python test posted unrelated pages; no_claim=a page kept inside a folder named for tests.
describe('isUnshownFile', () => {
  it.each([
    'web/src/list.test.tsx',
    'web/src/list.spec.ts',
    'web/src/__tests__/list.tsx',
    'web/src/__snapshots__/list.snap',
    'web/e2e/login.ts',
    'api/tests/test_accounts.py',
    'api/tests/factories/account.py',
    'api/app/accounts_test.py',
    'api/conftest.py',
    'server/list_test.go',
    'docs/setup.md',
    'README',
    '.github/workflows/ci.yml',
  ])('%s is no page', (file) => {
    expect(isUnshownFile(file)).toBe(true);
  });

  it.each([
    'web/src/app/accounts/page.tsx',
    'web/src/app/tests/page.tsx',
    'web/src/latest.tsx',
    'web/src/app/contest.py',
    'api/app/accounts.py',
    'web/src/readme-panel.tsx',
    'web/src/changelog.tsx',
  ])('%s may be one', (file) => {
    expect(isUnshownFile(file)).toBe(false);
  });
});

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
