import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Provider, ReleaseSource } from '@10db/contracts';
import { afterEach, expect, it } from 'vitest';
import { readManifests, recommend } from './recommend';

let dir = '';
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function repo(files: Record<string, string>): Promise<string[]> {
  dir = await mkdtemp(join(tmpdir(), 'recommend-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return Object.keys(files);
}

it('recommends the known frameworks a checkout depends on, runtime first, five at most, skipping what is watched', async () => {
  const files = await repo({
    'package.json': JSON.stringify({
      dependencies: { next: '^15.1.0', react: '19.0.0', 'left-pad': '1.0.0' },
      devDependencies: { vitest: '^3.0.0', typescript: '5.7.2' },
    }),
    'apps/web/package.json': JSON.stringify({
      dependencies: { '@mantine/core': '9.8.0', zod: 'workspace:*' },
      devDependencies: { typescript: '5.7.2' },
    }),
    'node_modules/next/package.json': JSON.stringify({ dependencies: { vue: '3.0.0' } }),
    'broken/package.json': '{ not json',
    'backend/pyproject.toml': '[project]\ndependencies = ["Django==6.1.1", "requests>=2"]\n',
    'backend/broken/pyproject.toml': '[project\n',
    'backend/requirements.txt': '# pinned\ncelery==5.4.0\n-r other.txt\nfastapi>=0.100\n',
    'backend/requirements-dev.txt': 'pytest==8.0.0\n',
  });
  const manifests = await readManifests(dir, () => Promise.resolve(files));
  expect(manifests.map((m) => m.path)).not.toContain('node_modules/next/package.json');

  const picked = recommend({
    project: 'ampsio',
    manifests,
    agent: Provider.Claude,
    watched: [{ source: ReleaseSource.Npm, name: 'react' }],
  });
  expect(picked.map((r) => [r.displayName, r.release.name, r.why])).toEqual([
    ['Next.js', 'next', 'ampsio uses next ^15.1.0 (package.json)'],
    ['Mantine', '@mantine/core', 'ampsio pins @mantine/core 9.8.0 (apps/web/package.json)'],
    ['zod', 'zod', 'ampsio uses zod (apps/web/package.json)'],
    ['Django', 'django/django', 'ampsio pins django 6.1.1 (backend/pyproject.toml)'],
    ['Claude Code', 'anthropics/claude-code', 'ampsio runs on Claude Code'],
  ]);

  // The agent's own releases are left out once something watches them; the freed place goes to a dependency.
  const again = recommend({
    project: 'ampsio',
    manifests,
    agent: Provider.Claude,
    watched: [{ source: ReleaseSource.Github, name: 'anthropics/claude-code' }],
  });
  expect(again.map((r) => r.displayName)).toEqual(['Next.js', 'React', 'Mantine', 'zod', 'Django']);
});
