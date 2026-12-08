import { AreaRole } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { deriveAreaCandidates, fileRouteApps, mergeCoupledCandidates } from './area-candidates';
import { indexPageFiles } from './route-pages';

/** A Next.js app router app whose product screens sit a folder below their route group. */
const NEXT_APP = [
  'package.json',
  'app/(marketing)/pricing/page.tsx',
  'app/(product)/app/[org]/page.tsx',
  'app/(product)/app/[org]/memos/page.tsx',
  'app/(product)/app/decisions/page.tsx',
  'app/(product)/app/knowledge/page.tsx',
  'app/(product)/app/settings/page.tsx',
  'app/(product)/app/settings/members/page.tsx',
  'app/(product)/auth/sign-in/page.tsx',
  'app/(product)/export/route.ts',
];

const pagesOf = (candidates: ReturnType<typeof deriveAreaCandidates>) =>
  candidates
    .filter((c) => c.role === AreaRole.Page)
    .map((c) => [c.label, c.route ?? null])
    .sort();

describe('app router screens', () => {
  it('lists each screen under a folder of screens as a page with its own route', () => {
    const candidates = deriveAreaCandidates(NEXT_APP);
    const pages = [
      ['app/(marketing)/pricing', '/pricing'],
      ['app/(product)/app/[org]/memos', null],
      ['app/(product)/app/decisions', '/app/decisions'],
      ['app/(product)/app/knowledge', '/app/knowledge'],
      ['app/(product)/app/settings', '/app/settings'],
      ['app/(product)/auth/sign-in', '/auth/sign-in'],
    ];
    expect(pagesOf(candidates)).toEqual(pages);
    // An endpoint is no page.
    expect(candidates.find((c) => c.label === 'app/(product)/export')?.role).toBeUndefined();
    // A dynamic folder's own page has no single address.
    const [app] = fileRouteApps(NEXT_APP);
    expect(app && indexPageFiles(NEXT_APP, app)).toEqual([
      { file: 'app/(product)/app/[org]/page.tsx' },
    ]);

    // Screens that always change together are still screens of their own.
    const together = ['decisions', 'knowledge'].map((s) => `app/(product)/app/${s}/page.tsx`);
    const commits = [together, together, together, together];
    expect(pagesOf(mergeCoupledCandidates(candidates, commits))).toEqual(pages);
  });

  it('reads a Next app with no route group', () => {
    const files = ['package.json', 'next.config.ts', 'app/layout.tsx', 'app/about/page.tsx'];
    expect(pagesOf(deriveAreaCandidates(files))).toEqual([['app/about', '/about']]);
  });
});
