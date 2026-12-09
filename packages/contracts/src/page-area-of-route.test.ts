import { describe, expect, it } from 'vitest';
import { AreaRole, pageAreaOfRoute } from './page-areas';

const page = (name: string, route?: string) => ({
  name,
  globs: [],
  role: AreaRole.Page,
  ...(route === undefined ? {} : { route }),
});

describe('pageAreaOfRoute', () => {
  const areas = [
    page('home', '/'),
    page('settings', '/settings'),
    page('billing', '/settings/billing'),
    page('noroute'),
    { name: 'ui', globs: [], role: AreaRole.Shared, route: '/ui' },
  ];

  it.each([
    ['/settings', 'settings'],
    ['/settings/', 'settings'],
    ['/settings?tab=1', 'settings'],
    ['/settings#top', 'settings'],
    ['/settings/billing/invoices', 'billing'],
    ['/settings/billingx', 'settings'],
    ['/settingsx', 'home'],
    ['/', 'home'],
    ['/ui', 'home'],
  ])('%s is the page %s', (route, name) => {
    expect(pageAreaOfRoute(route, areas)).toBe(name);
  });

  it('is null when no page route is a prefix', () => {
    expect(pageAreaOfRoute('/settings', [page('plan', '/plan')])).toBeNull();
    expect(pageAreaOfRoute('/x', [])).toBeNull();
  });
});
