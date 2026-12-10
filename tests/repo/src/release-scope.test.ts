import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runWithFakeGh } from './fake-gh';
import { repoRoot } from './workspace';

const script = join(repoRoot, 'scripts/release-scope.mjs');
const env = { EVENT_NAME: 'pull_request', REPOSITORY: 'owner/repo', PR_NUMBER: '7' };

interface File {
  filename: string;
  status: string;
  patch?: string;
}
const modified = (filename: string, patch?: string): File => ({
  filename,
  status: 'modified',
  ...(patch === undefined ? {} : { patch }),
});
const version = (from: string, to: string) =>
  `@@ -1,3 +1,3 @@\n {\n-  "version": "${from}",\n+  "version": "${to}",\n   "name": "x"\n }`;

/** Runs the script over the pull request's files and returns the `release_only` step output. */
function decide(files: readonly File[], event = env.EVENT_NAME): string {
  const dir = mkdtempSync(join(tmpdir(), 'release-scope-'));
  try {
    const output = join(dir, 'output');
    runWithFakeGh(
      script,
      [
        {
          args: 'api --paginate repos/owner/repo/pulls/7/files',
          stdout: files.map((file) => JSON.stringify(file)).join('\n') + '\n',
        },
      ],
      { ...env, EVENT_NAME: event, GITHUB_OUTPUT: output },
    );
    return readFileSync(output, 'utf8').trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('scripts/release-scope.mjs', () => {
  it('says true for release-please’s files with version lines only', () => {
    const changelog: File = { filename: 'CHANGELOG.md', status: 'modified' };
    expect(
      decide([
        changelog,
        modified('.release-please-manifest.json', '@@ -1 +1 @@\n-{".":"0.1.0"}\n+{".":"0.2.0"}'),
        modified('package.json', version('0.1.0', '0.2.0')),
        modified(
          'apps/desktop/src-tauri/Cargo.lock',
          '@@ -1 +1 @@\n-version = "0.1.0"\n+version = "0.2.0"',
        ),
      ]),
    ).toBe('release_only=true');
  });

  it.each([
    [
      'a dependency edit in package.json',
      [modified('package.json', '@@ -1 +1 @@\n-  "zod": "1.0.0",\n+  "zod": "2.0.0",')],
    ],
    [
      'a version bump beside other code',
      [
        modified('package.json', version('0.1.0', '0.2.0')),
        modified('apps/daemon/src/a.ts', '@@ -1 +1 @@\n-a\n+b'),
      ],
    ],
    ['a version file with no patch', [modified('package.json')]],
    [
      'a renamed release file',
      [{ ...modified('package.json', version('1', '2')), previous_filename: 'old.json' }],
    ],
  ])('says false for %s', (_name, files) => {
    expect(decide(files)).toBe('release_only=false');
  });

  it('says false off a pull request, where nothing is known', () => {
    expect(decide([{ filename: 'CHANGELOG.md', status: 'modified' }], 'push')).toBe(
      'release_only=false',
    );
  });
});
