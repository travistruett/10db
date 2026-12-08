import { execFile } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import narrowDbReads from '../../../tools/lint-plugin/narrow-db-reads.ts';
import { repoRoot } from './workspace';

const run = promisify(execFile);

// The probes are excluded from the normal lint run, so they are linted from a sandbox outside the
// repository: a copy of the repository's own config, whose plugin path is made absolute, over files at the
// paths the config's `files` match.
const sandbox = mkdtempSync(join(tmpdir(), '10db-lint-probes-'));
cpSync(resolve(repoRoot, 'tests/repo/fixtures/lint-probes'), sandbox, { recursive: true });
writeFileSync(
  join(sandbox, 'vite.config.ts'),
  readFileSync(resolve(repoRoot, 'vite.config.ts'), 'utf8').replace(
    './tools/lint-plugin/index.ts',
    resolve(repoRoot, 'tools/lint-plugin/index.ts'),
  ),
);
writeFileSync(join(sandbox, 'package.json'), '{"name":"probe","private":true,"type":"module"}\n');
symlinkSync(resolve(repoRoot, 'node_modules'), join(sandbox, 'node_modules'));
writeFileSync(
  join(sandbox, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: { strict: true, module: 'preserve', noEmit: true, types: [] },
  }),
);
const READER =
  "import { listWorkstreams } from '@10db/db';\nexport const read = listWorkstreams;\n";
const probes: Record<string, string> = {
  'apps/daemon/src/scheduler/scheduler.ts': READER,
  'apps/daemon/src/scheduler/scheduler.test.ts': READER,
  'apps/daemon/src/daemon/services.ts': READER,
  'apps/daemon/src/scheduler/namespace.ts':
    "import * as db from '@10db/db';\nexport const all = db;\n",
  'apps/daemon/src/scheduler/export-all.ts': "export * from '@10db/db';\n",
  'apps/daemon/src/watcher/remove.ts':
    "import { rmSync } from 'node:fs';\nexport const remove = (dir: string, deep: boolean) => {\n  rmSync(dir, deep ? { recursive: true } : {});\n};\n",
};
for (const [path, text] of Object.entries(probes)) {
  mkdirSync(dirname(join(sandbox, path)), { recursive: true });
  writeFileSync(join(sandbox, path), text);
}
afterAll(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

const LintReport = z.object({
  diagnostics: z.array(z.object({ code: z.string(), filename: z.string() })),
});

const diagnosticsIn = (stdout: string): string[] =>
  LintReport.parse(JSON.parse(stdout.slice(stdout.indexOf('{')))).diagnostics.map(
    (d) => `${d.code} ${d.filename}`,
  );

/** The linter's JSON report: it exits non-zero when it finds something, which is the point here. */
async function lintProbes(): Promise<string[]> {
  try {
    const { stdout } = await run(
      resolve(repoRoot, 'node_modules/.bin/vp'),
      ['lint', '-c', 'vite.config.ts', '--format', 'json', '.'],
      { cwd: sandbox },
    );
    return diagnosticsIn(stdout);
  } catch (error) {
    if (error instanceof Error && 'stdout' in error && typeof error.stdout === 'string')
      return diagnosticsIn(error.stdout);
    throw error;
  }
}

describe('lint rules fire', () => {
  it('reports what the probes break, through the repository config', async () => {
    const found = await lintProbes();
    // A floating promise, git without an env, a deep import.
    expect(found).toContain('typescript(no-floating-promises) floating-promise.ts');
    expect(found).toContain('10db(git-env-in-tests) git-spawn.test.ts');
    expect(found).toContain('eslint(no-restricted-imports) deep-import.ts');
    // The engine reads narrow queries: a named reader, a namespace import and `export *` are refused;
    // a test and the API's list routes may import a reader.
    expect(found).toContain('10db(narrow-db-reads) apps/daemon/src/scheduler/scheduler.ts');
    expect(found).toContain('10db(narrow-db-reads) apps/daemon/src/scheduler/namespace.ts');
    expect(found).toContain('10db(narrow-db-reads) apps/daemon/src/scheduler/export-all.ts');
    expect(found).not.toContain(
      '10db(narrow-db-reads) apps/daemon/src/scheduler/scheduler.test.ts',
    );
    expect(found).not.toContain('10db(narrow-db-reads) apps/daemon/src/daemon/services.ts');
    // A recursive removal that only some paths take is still on the main thread.
    expect(found).toContain('10db(no-sync-tree-removal) apps/daemon/src/watcher/remove.ts');
  });

  describe('narrow-db-reads', () => {
    RuleTester.describe = describe;
    RuleTester.it = it;
    const at = (file: string) => ({ code: READER, filename: resolve(repoRoot, file) });

    new RuleTester().run('narrow-db-reads', narrowDbReads, {
      valid: [
        at('apps/daemon/src/daemon/services.ts'),
        at('apps/daemon/src/scheduler/scheduler.test.ts'),
      ],
      invalid: [
        'apps/daemon/src/scheduler/scheduler.ts',
        'apps/daemon/src/watcher/watcher.ts',
        'apps/daemon/src/inbox/service.ts',
        'apps/daemon/src/trust/index.ts',
      ].map((file) => ({
        ...at(file),
        errors: [{ message: /listWorkstreamPlaces/ }],
      })),
    });
  });
});
