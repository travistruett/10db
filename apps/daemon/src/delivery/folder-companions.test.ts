import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findCompanions, importedPaths } from './folder-companions';

const DJANGO_IMPORT =
  'from apps.signals.constants import COVERAGE_FLAG_DETECTOR_VERSION\nfrom django.db import models\n';

// [what it shows, importing file, its text, the uncommitted files, the ones it imports]
const CASES: readonly (readonly [string, string, string, readonly string[], readonly string[]])[] =
  [
    [
      'a relative TypeScript import',
      'src/use.ts',
      "import { x } from './lib';\n",
      ['src/lib.ts', 'src/other.ts'],
      ['src/lib.ts'],
    ],
    [
      'a parent import written with a .js extension',
      'src/a/use.ts',
      "import { x } from '../lib.js';\n",
      ['src/lib.ts', 'src/a/lib.ts'],
      ['src/lib.ts'],
    ],
    [
      'a folder import through index.ts',
      'src/use.ts',
      "export * from './parts';\n",
      ['src/parts/index.ts'],
      ['src/parts/index.ts'],
    ],
    [
      'a parenthesized Python import across lines, with comments',
      'pkg/a.py',
      'from . import (\n    constants,  # the limits (all)\n    errors,\n)\n',
      ['pkg/constants.py', 'pkg/errors.py', 'pkg/other.py'],
      ['pkg/constants.py', 'pkg/errors.py'],
    ],
    [
      'an alias import by path suffix',
      'src/use.ts',
      "import x from '@/lib/thing';\n",
      ['src/lib/thing.ts', 'src/lib/other.ts'],
      ['src/lib/thing.ts'],
    ],
    [
      'a require and a dynamic import',
      'src/use.js',
      "const a = require('./a');\nconst b = await import('./b.js');\n",
      ['src/a.js', 'src/b.js', 'src/c.js'],
      ['src/a.js', 'src/b.js'],
    ],
    [
      'a bare package, which is not a file in the folder',
      'src/use.ts',
      "import React from 'react';\n",
      ['src/react.ts'],
      [],
    ],
    [
      'Python relative imports of a sibling, a name and the parent package',
      'pkg/sub/a.py',
      'from .b import x\nfrom . import c\nfrom .. import d\n',
      ['pkg/sub/b.py', 'pkg/sub/c.py', 'pkg/d.py', 'pkg/e.py'],
      ['pkg/d.py', 'pkg/sub/b.py', 'pkg/sub/c.py'],
    ],
    [
      'a Python import of a module under a project root the folder holds deeper',
      'amps/backend/apps/methods/services/coverage.py',
      DJANGO_IMPORT,
      ['amps/backend/apps/signals/constants.py', 'amps/backend/apps/signals/other.py'],
      ['amps/backend/apps/signals/constants.py'],
    ],
    [
      'a Python import of a module as a name from its package',
      'amps/backend/apps/methods/services/coverage.py',
      'from apps.signals import constants\n',
      ['amps/backend/apps/signals/constants.py'],
      ['amps/backend/apps/signals/constants.py'],
    ],
    [
      'a Python import of a package through __init__.py, and a plain import statement',
      'app/main.py',
      'import pkg.core, os\n',
      ['app/pkg/core/__init__.py', 'app/pkg/other.py'],
      ['app/pkg/core/__init__.py'],
    ],
    [
      'a Python library import that matches nothing changed',
      'app/main.py',
      'import numpy as np\nfrom django.db import models\n',
      ['app/foo.py'],
      [],
    ],
  ];

describe('the changed files a file imports', () => {
  it.each(CASES)('reads %s', (_name, file, text, pool, expected) => {
    expect(importedPaths(file, text, new Set(pool))).toEqual(expected);
  });
});

describe('the changed files that go with the listed ones', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('follows imports both ways through other changed files, and reads no link or big file', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'companions-'));
    roots.push(folder);
    const files: Record<string, string> = {
      'src/lib.ts': 'export const x = 1;\n',
      'src/use.ts': "import { x } from './lib';\n",
      'src/page.ts': "import { x } from './use';\n",
      'src/base.ts': 'export const y = 2;\n',
      'src/uses-base.ts': "import { y } from './base';\n",
      'src/big.ts': `import { x } from './lib';\n${'//'.padEnd(300_000, '-')}\n`,
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    }
    writeFileSync(join(folder, 'secret.ts'), "import { x } from './lib';\n");
    symlinkSync(join(folder, 'secret.ts'), join(folder, 'src/link.ts'));
    const changed = [...Object.keys(files), 'src/link.ts', 'src/gone.ts'];

    // lib.ts is listed: its importer, that importer's importer and nothing else go with it. A deleted
    // file has no text to read and is not an error.
    expect(await findCompanions({ folder, changed, listed: ['src/lib.ts'] })).toEqual([
      { path: 'src/page.ts', with: 'src/use.ts' },
      { path: 'src/use.ts', with: 'src/lib.ts' },
    ]);
    // Listing the importer instead finds what it imports, and what imports that.
    expect(await findCompanions({ folder, changed, listed: ['src/page.ts'] })).toEqual([
      { path: 'src/lib.ts', with: 'src/use.ts' },
      { path: 'src/use.ts', with: 'src/page.ts' },
    ]);
  });
});
