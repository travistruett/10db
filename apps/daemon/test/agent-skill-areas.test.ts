import { realpathSync } from 'node:fs';
import { ProjectDto } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { classifyPath } from '../src/guard/paths';
import type { apiClient } from './api-client';
import { createSkillFixture, type SkillFixture } from './agent-skill-daemon';
import { createTempRepo } from './fixtures';

let skill: SkillFixture;
let api: ReturnType<typeof apiClient>;

beforeEach(async () => {
  skill = createSkillFixture('areas');
  ({ api } = await skill.start());
});
afterEach(() => skill.close());

async function createProject(name: string, areas: unknown[]): Promise<ProjectDto> {
  const repo = createTempRepo();
  skill.repos.push(repo);
  return api.post('/projects', ProjectDto, {
    name,
    repoPath: realpathSync(repo.path),
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas,
  });
}

const areas = (...args: string[]) => skill.cli(['areas', ...args]);

const Output = z.strictObject({
  project: z.strictObject({ id: z.string(), name: z.string() }),
  files: z.array(z.strictObject({ path: z.string(), areas: z.array(z.string()) })),
});

async function json(...args: string[]) {
  const ran = await areas(...args, '--json');
  expect(ran.stderr).toBe('');
  return Output.parse(JSON.parse(ran.stdout));
}

describe('10db-task areas, bundled, against the real daemon', () => {
  // `areas` once matched raw globs.
  it('puts each path in the areas classifyPath does', async () => {
    const project = await createProject('demo', [
      { name: 'web', globs: ['src/**'] },
      { name: 'components', globs: ['src/components/**'] },
      { name: 'docs', globs: ['docs/café/**'] },
      { name: 'readme', globs: ['Read.me'] },
      { name: 'ci', globs: ['.github/**'] },
      { name: 'rest', globs: ['rest/**'], catchAll: true },
    ]);
    const paths = [
      'src/x.ts',
      'src/components/record.tsx',
      'src/components/My File (1).tsx',
      'src/[id]/page.tsx',
      'src/.hidden',
      '.gitignore',
      '.github/workflows/ci.yml',
      'SRC/Upper.ts',
      'docs/café/notes.md'.normalize('NFD'),
      'read.me',
      'rest/x',
      '..foo',
      'a..b',
      '.git/config',
      'vendor/.git',
      'src/.GIT/config',
    ];

    const read = await json(project.id, ...paths);
    expect(read.project).toEqual({ id: project.id, name: 'demo' });
    expect(read.files).toEqual(
      paths.map((path) => ({ path, areas: classifyPath(path, project.areas, []).areas })),
    );
    // What the classifier says on every host, so the comparison above is not of two empty answers.
    const held = new Map(read.files.map((f) => [f.path, f.areas]));
    expect(held.get('src/components/record.tsx')).toEqual(['web', 'components']);
    expect(held.get('src/.hidden')).toEqual(['web']);
    expect(held.get('docs/café/notes.md'.normalize('NFD'))).toEqual(['docs']);
    expect(held.get('.gitignore')).toEqual(['rest']);
    expect(held.get('.git/config')).toEqual([]);

    // A leading ./ names the same file, and a unique name the same project.
    expect(await json('demo', './src/x.ts', '././.github/a')).toEqual({
      project: read.project,
      files: [
        { path: 'src/x.ts', areas: ['web'] },
        { path: '.github/a', areas: ['ci'] },
      ],
    });
    const text = await areas(project.id, './src/x.ts', 'src/components/a b.ts', '.git/config');
    expect(text).toMatchObject({
      code: 0,
      stderr: '',
      stdout: 'src/x.ts\tweb\nsrc/components/a b.ts\tweb, components\n.git/config\t(no area)\n',
    });

    // With no catch-all, a path no glob covers is in no area, and says so.
    const bare = await createProject('bare', [{ name: 'web', globs: ['src/**'] }]);
    expect((await json('bare', 'README.md')).files).toEqual([{ path: 'README.md', areas: [] }]);
    expect((await areas(bare.id, 'README.md')).stdout).toBe('README.md\t(no area)\n');
  });

  // `src/../outside.ts` was once placed in `src`'s area.
  it('refuses the whole line rather than answering part of it', async () => {
    await createProject('demo', [{ name: 'web', globs: ['src/**', '-*'] }]);
    const twins = [
      await createProject('twin', [{ name: 'web', globs: ['src/**'] }]),
      await createProject('twin', [{ name: 'web', globs: ['src/**'] }]),
    ];
    const refused = async (args: readonly string[], says: string) => {
      const ran = await areas(...args);
      expect(ran, JSON.stringify(args)).toMatchObject({ code: 1, stdout: '' });
      expect(ran.stderr).toContain(says);
    };

    for (const given of [
      'src/../outside.ts',
      '../foo',
      '/etc/hosts',
      'C:/repo/a.ts',
      'src\\a.ts',
      'src/a\tb',
      'a//b',
      'src/',
      './',
      '',
    ])
      await refused(['demo', 'src/ok.ts', given], `not ${JSON.stringify(given)}`);
    for (const args of [[], ['demo'], ['demo', '--json']]) await refused(args, 'usage: areas');
    for (const word of ['--jsno', '-x.ts', '--file', '-', '--a b'])
      await refused(['demo', 'src/ok.ts', word], `Unsupported option ${word}. usage: areas`);
    await refused(['demo', '--json', 'src/ok.ts', '--json'], '--json is given twice');
    await refused(['nothing', 'src/ok.ts'], 'No project nothing. Projects:');
    await refused(
      ['twin', 'src/ok.ts'],
      `More than one project is named twin: ${twins.map((t) => `twin (${t.id})`).join(', ')}`,
    );

    // A file whose name starts with a dash is named with ./ before it.
    expect((await json('demo', './-x.ts', './--json')).files).toEqual([
      { path: '-x.ts', areas: ['web'] },
      { path: '--json', areas: ['web'] },
    ]);
  });
});
