import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './workspace';

// The probes are excluded from the normal lint run; `ignore: false` lints them anyway.
const eslint = new ESLint({ cwd: repoRoot, ignore: false });

async function ruleIdsFor(probe: string): Promise<string[]> {
  const [result] = await eslint.lintFiles([
    resolve(repoRoot, 'tests/repo/fixtures/lint-probes', probe),
  ]);
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'fatal');
}

describe('lint rules fire', () => {
  it('reports floating promises (type-aware rules are on)', async () => {
    expect(await ruleIdsFor('floating-promise.ts')).toContain(
      '@typescript-eslint/no-floating-promises',
    );
  });

  it('reports test code that runs git without naming its environment', async () => {
    expect(await ruleIdsFor('git-spawn.test.ts')).toContain('no-restricted-syntax');
  });

  it('reports deep imports into a workspace package', async () => {
    expect(await ruleIdsFor('deep-import.ts')).toContain('no-restricted-imports');
  });

  describe('full-list readers', () => {
    const source =
      "import { listWorkstreams } from '@10db/db';\nexport const read = listWorkstreams;\n";

    // The text is linted as if it were the named file, which must exist for the type-aware parser.
    async function messagesFor(file: string): Promise<string[]> {
      const [result] = await eslint.lintText(source, { filePath: resolve(repoRoot, file) });
      return (result?.messages ?? [])
        .filter((m) => m.ruleId === 'no-restricted-imports')
        .map((m) => m.message);
    }

    it('keeps engine code from importing one and names the narrow query', async () => {
      for (const file of [
        'apps/daemon/src/scheduler/scheduler.ts',
        'apps/daemon/src/watcher/watcher.ts',
        'apps/daemon/src/inbox/service.ts',
        'apps/daemon/src/trust/index.ts',
      ]) {
        const [message] = await messagesFor(file);
        expect(message, file).toContain('listWorkstreamPlaces');
      }
    });

    it('lets the API list routes and tests import one', async () => {
      expect(await messagesFor('apps/daemon/src/daemon/services.ts')).toEqual([]);
      expect(await messagesFor('apps/daemon/src/scheduler/scheduler.test.ts')).toEqual([]);
    });
  });
});
