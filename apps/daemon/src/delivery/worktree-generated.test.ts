import { describe, expect, it } from 'vitest';
import { GENERATED, generateCommand, makesDir } from './worktree-generated';

const ENV =
  'pnpm_config_manage_package_manager_versions=false COREPACK_ENABLE_STRICT=0 COREPACK_ENABLE_AUTO_PIN=0';

describe('generateCommand', () => {
  it('runs only the generators of the directories asked for, and fails when pnpm finds no such package', () => {
    expect(generateCommand("/opt/it's/pnpm", ['packages/db/drizzle/'])).toBe(
      `${ENV} '/opt/it'\\''s/pnpm' --filter '@10db/db' --fail-if-no-match generate`,
    );
  });

  it("re-creates a batch's migrations one run each, in order, custom ones with --custom", () => {
    const command = generateCommand(
      '/usr/bin/pnpm',
      GENERATED.map((g) => g.dir),
      [
        { tag: '0042_add_x', name: 'add_x', custom: false },
        { tag: '0043_it-s', name: "it's", custom: true },
      ],
    );
    const run = `${ENV} '/usr/bin/pnpm' --filter '@10db/db' --fail-if-no-match generate`;
    expect(command.split(' && ')).toEqual([
      `${run} --name 'add_x'`,
      `${run} --custom --name 'it'\\''s'`,
    ]);
  });
});

describe('makesDir', () => {
  const migrations = {
    dir: 'packages/db/drizzle/',
    manifest: 'packages/db/package.json',
    name: '@10db/db',
  };
  const manifest = (fields: Record<string, unknown>): string => JSON.stringify(fields);

  it('is true for the package that makes the directory with its generate script', () => {
    expect(
      makesDir(
        migrations,
        manifest({ name: '@10db/db', scripts: { generate: 'drizzle-kit generate' } }),
      ),
    ).toBe(true);
  });

  it.each([
    ['no package.json', null],
    ['another package', manifest({ name: '@acme/db', scripts: { generate: 'x' } })],
    ['no generate script', manifest({ name: '@10db/db', scripts: { build: 'x' } })],
    [
      'a generate script that is not a command',
      manifest({ name: '@10db/db', scripts: { generate: 1 } }),
    ],
    ['no scripts', manifest({ name: '@10db/db' })],
    ['JSON that is not an object', '["@10db/db"]'],
    ['text that is not JSON', '{ name: @10db/db'],
  ])('is false for %s', (_case, text) => {
    expect(makesDir(migrations, text)).toBe(false);
  });
});
