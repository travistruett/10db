import { AreaRole, type AreaDef } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { qaForcedBy } from './forced-qa';

const area = (role: AreaDef['role'], globs: string[]): Pick<AreaDef, 'role' | 'globs'> => ({
  role,
  globs,
});

// Value: protects=frontend detection that adds a QA step to a run under way; fails_when=an edit to a page
// file adds no QA step, or a docs, test or server change adds one; why_new=pure rule table in step-routing
// core; no_claim=the QA step really drives a browser.
describe('qaForcedBy', () => {
  const pages = [area(AreaRole.Page, ['apps/web/**'])];

  it('names the first changed file in a page area', () => {
    expect(qaForcedBy(['README.md', 'apps/web/page.ts', 'apps/web/b.ts'], pages)).toBe(
      'apps/web/page.ts',
    );
  });

  it('falls back to UI extensions when the project has no page area', () => {
    const none = [{ globs: ['apps/api/**'] }];
    expect(qaForcedBy(['apps/api/server.ts', 'src/Button.tsx'], none)).toBe('src/Button.tsx');
    expect(qaForcedBy(['styles/app.scss'], [])).toBe('styles/app.scss');
    expect(qaForcedBy(['apps/api/server.ts'], none)).toBeNull();
  });

  it('never counts tests, end-to-end specs or Markdown', () => {
    expect(
      qaForcedBy(
        ['apps/web/page.test.tsx', 'apps/web/e2e/flow.ts', 'apps/web/notes.md', 'x/y.spec.tsx'],
        pages,
      ),
    ).toBeNull();
    expect(qaForcedBy(['src/Button.test.tsx', 'e2e/login.tsx', 'docs/ui.html.md'], [])).toBeNull();
  });
});
