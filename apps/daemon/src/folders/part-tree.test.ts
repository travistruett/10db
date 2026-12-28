import { AreaRole } from '@10db/contracts';
import { expect, it } from 'vitest';
import { partTree } from './part-tree';

/** The tree as lines, each indented under its part. */
function lines(files: readonly string[], areas: Parameters<typeof partTree>[2] = []): string[] {
  const parts = partTree(files, [], areas);
  const below = (parent: string | null, depth: number): string[] =>
    parts
      .filter((p) => p.parent === parent)
      .flatMap((p) => [`${'  '.repeat(depth)}${p.name} = ${p.path}`, ...below(p.path, depth + 1)]);
  return below(null, 0);
}

it('lists apps and packages, the modules in them, the pages by their label and the theme', () => {
  expect(
    lines(
      [
        'package.json',
        'README.md',
        '.github/workflows/ci.yml',
        'apps/web/package.json',
        'apps/web/src/theme.ts',
        'apps/web/src/theme.test.ts',
        'apps/web/src/shell/nav.tsx',
        'apps/web/src/views/shape/index.tsx',
        'apps/web/src/views/shape/parts/row.tsx',
        'apps/web/src/views/inbox/index.tsx',
        'apps/web/dist/out.js',
        'packages/db/package.json',
        'packages/db/src/index.ts',
      ],
      [
        {
          name: 'shape',
          label: 'Plan',
          role: AreaRole.Page,
          globs: ['apps/web/src/views/shape/**'],
        },
      ],
    ),
  ).toEqual([
    'Database = packages/db',
    'Web = apps/web',
    '  Pages = apps/web/src/views',
    '    Inbox = apps/web/src/views/inbox',
    '    Plan = apps/web/src/views/shape',
    '  Shell = apps/web/src/shell',
    '  Theme = apps/web/src/theme.ts',
  ]);
});

it('looks past wrappers, a lone route group and route parameters, and keeps the sides of an app apart', () => {
  expect(
    lines([
      'amps/backend/pyproject.toml',
      'amps/backend/apps/work/models.py',
      'amps/backend/apps/chat/models.py',
      'amps/frontend/package.json',
      'amps/frontend/app/(app)/work/page.tsx',
      'amps/frontend/app/(app)/work/[id]/page.tsx',
      'amps/frontend/src/work/list.tsx',
      'amps/site/package.json',
      'amps/site/app/(marketing)/pricing/page.tsx',
      'amps/site/app/(marketing)/about/page.tsx',
      'amps/site/app/(product)/home/page.tsx',
    ]),
  ).toEqual([
    'Backend = amps/backend',
    '  Chat = amps/backend/apps/chat',
    '  Work = amps/backend/apps/work',
    'Frontend = amps/frontend',
    '  Work (App) = amps/frontend/app/(app)/work',
    '  Work (Src) = amps/frontend/src/work',
    'Site = amps/site',
    '  Marketing = amps/site/app/(marketing)',
    '    About = amps/site/app/(marketing)/about',
    '    Pricing = amps/site/app/(marketing)/pricing',
    '  Product = amps/site/app/(product)',
  ]);
});

it('says which recent changes touched each part, and adds a file a record names', () => {
  const parts = partTree(
    ['api/orders/view.py', 'api/users/view.py', 'web/app.ts'],
    [['api/orders/view.py', 'api/users/view.py'], ['web/app.ts'], ['api/users/view.py']],
    [],
    ['api/users/view.py', 'api/gone'],
  );
  expect(Object.fromEntries(parts.map((p) => [p.path, p.changes]))).toEqual({
    api: [0, 2],
    'api/orders': [0],
    'api/users': [0, 2],
    'api/users/view.py': [0, 2],
    web: [1],
  });
});
