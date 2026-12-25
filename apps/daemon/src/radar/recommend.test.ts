import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Provider, ReleaseSource, TopicRecommendation } from '@10db/contracts';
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
    // Poetry's list-of-constraints form sits beside a project table; neither costs the other.
    'backend/pyproject.toml':
      '[project]\ndependencies = ["Pydantic==6.1.1", "requests>=2"]\n[tool.poetry.dependencies]\nnumpy = [{ version = "1.0", python = "<3.9" }]\nweird = 3\n',
    'backend/broken/pyproject.toml': '[project\n',
    'backend/requirements.txt': '# pinned\ncelery==5.4.0\n-r other.txt\nfastapi>=0.100\n',
    'backend/requirements-dev.txt': 'pytest==8.0.0\nplaywright==1.0\n',
    [`${'deep/'.repeat(80)}pyproject.toml`]: '[project]\ndependencies = ["flask==3.0.0"]\n',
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
    ['Pydantic', 'pydantic/pydantic', 'ampsio pins pydantic 6.1.1 (backend/pyproject.toml)'],
    ['Claude Code', 'anthropics/claude-code', 'ampsio runs on Claude Code'],
  ]);

  // The agent's own releases are left out once something watches them; the freed place goes to a dependency.
  const again = recommend({
    project: 'ampsio',
    manifests,
    agent: Provider.Claude,
    watched: [{ source: ReleaseSource.Github, name: 'anthropics/claude-code' }],
  });
  expect(again.map((r) => r.displayName)).toEqual([
    'Next.js',
    'React',
    'Mantine',
    'zod',
    'Pydantic',
  ]);

  // Python's playwright is not the npm package, and a deep manifest's path is elided to fit the contract.
  const rest = recommend({
    project: 'ampsio',
    manifests,
    agent: null,
    watched: [
      { source: ReleaseSource.Npm, name: 'next' },
      { source: ReleaseSource.Npm, name: 'react' },
      { source: ReleaseSource.Npm, name: '@mantine/core' },
      { source: ReleaseSource.Npm, name: 'zod' },
      { source: ReleaseSource.Github, name: 'pydantic/pydantic' },
    ],
  });
  expect(rest.map((r) => r.displayName)).not.toContain('Playwright');
  for (const r of rest) expect(TopicRecommendation.safeParse(r).success).toBe(true);
  const flask = rest.find((r) => r.displayName === 'Flask');
  expect(flask?.why).toMatch(/^ampsio pins flask 3\.0\.0 \(…/);
  expect(flask?.why.endsWith('/pyproject.toml)')).toBe(true);
});
