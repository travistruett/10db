import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import narrowDbReads from '../../../tools/lint-plugin/narrow-db-reads.ts';
import { repoRoot } from './workspace';

const run = promisify(execFile);

// The probes are excluded from the normal lint run, so they are linted from a copy outside the
// repository with the repository's own config.
const probeDir = mkdtempSync(join(tmpdir(), '10db-lint-probes-'));
cpSync(resolve(repoRoot, 'tests/repo/fixtures/lint-probes'), probeDir, { recursive: true });
writeFileSync(
  join(probeDir, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: { strict: true, module: 'preserve', noEmit: true, types: [] },
  }),
);
afterAll(() => {
  rmSync(probeDir, { recursive: true, force: true });
});

const LintReport = z.object({
  diagnostics: z.array(z.object({ code: z.string(), filename: z.string() })),
});

const diagnosticsIn = (stdout: string): string[] =>
  LintReport.parse(JSON.parse(stdout.slice(stdout.indexOf('{')))).diagnostics.map(
    (d) => `${d.code} ${d.filename.split('/').pop() ?? ''}`,
  );

/** The linter's JSON report: it exits non-zero when it finds something, which is the point here. */
async function lintProbes(): Promise<string> {
  try {
    const { stdout } = await run(
      resolve(repoRoot, 'node_modules/.bin/vp'),
      ['lint', '-c', 'vite.config.ts', '--type-aware', '--format', 'json', probeDir],
      { cwd: repoRoot },
    );
    return stdout;
  } catch (error) {
    if (error instanceof Error && 'stdout' in error && typeof error.stdout === 'string')
      return error.stdout;
    throw error;
  }
}

describe('lint rules fire', () => {
  it('reports what the probes break: a floating promise, git without an env, a deep import', async () => {
    const found = diagnosticsIn(await lintProbes());
    expect(found).toContain('typescript(no-floating-promises) floating-promise.ts');
    expect(found).toContain('10db(git-env-in-tests) git-spawn.test.ts');
    expect(found).toContain('eslint(no-restricted-imports) deep-import.ts');
  });

  describe('narrow-db-reads', () => {
    RuleTester.describe = describe;
    RuleTester.it = it;
    const code =
      "import { listWorkstreams } from '@10db/db';\nexport const read = listWorkstreams;\n";
    const at = (file: string) => ({ code, filename: resolve(repoRoot, file) });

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
