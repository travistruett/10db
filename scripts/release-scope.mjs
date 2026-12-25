#!/usr/bin/env node
// Says whether a pull request changes nothing but release-please's release metadata, so the heavy
// jobs of .github/workflows/ci.yml can skip their steps: it prints and writes `release_only=true` or
// `release_only=false`. Release-please rewrites its pull request after every merge to main, and each
// rewrite would otherwise run the whole suite over a version bump
// (docs/architecture/decisions/2026-12-09-a-release-pull-request-skips-the-heavy-ci-jobs.md).
// The answer comes from the pull request's files and their patches, never from the branch name: a
// file counts only when every changed line is one release-please writes (the changelog, the manifest
// entry, a version field), so a dependency or code change in the same files still runs everything.
// Any other event, and whatever stops the patches from being known (a failed lookup, an empty list,
// a list at the API's cap, a file without a patch), is `false`.
// Usage: EVENT_NAME=<event> REPOSITORY=<owner>/<repo> PR_NUMBER=<n> GH_TOKEN=<token> \
//   [GITHUB_OUTPUT=<file>] node scripts/release-scope.mjs
// Always exits 0 when it could write the answer.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

// The pull request files API returns at most 3000 files; a list that long may be cut short.
const FILES_API_LIMIT = 3000;
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

const VERSION_JSON_LINE = /^[+-]\s*"version":\s*"[^"]+",?$/;
const VERSION_TOML_LINE = /^[+-]version = "[^"]+"$/;
const VERSION_TS_LINE =
  /^[+-]export const DAEMON_VERSION = '[^']+'; \/\/ x-release-please-version$/;
// The manifest is one line, `{".":"0.1.0"}`, and may be pretty-printed over three.
const MANIFEST_LINE = /^[+-]\s*(\{\s*)?"\.":\s*"[^"]+"(\s*\})?$|^[+-]\s*[{}]$/;

// The files release-please writes (release-please-config.json) and the changed lines it may write.
// A null rule is a file whose every line is its own, the generated changelog.
const RELEASE_FILES = new Map([
  ['CHANGELOG.md', null],
  ['.release-please-manifest.json', MANIFEST_LINE],
  ['package.json', VERSION_JSON_LINE],
  ['apps/daemon/src/version.ts', VERSION_TS_LINE],
  ['apps/desktop/src-tauri/tauri.conf.json', VERSION_JSON_LINE],
  ['apps/desktop/src-tauri/Cargo.toml', VERSION_TOML_LINE],
  ['apps/desktop/src-tauri/Cargo.lock', VERSION_TOML_LINE],
]);

/** True when `file` ({filename, status, patch}) is one release-please changed, and only in its own lines. */
function isReleaseChange(file) {
  if (!RELEASE_FILES.has(file.filename)) return false;
  const rule = RELEASE_FILES.get(file.filename);
  if (rule === null) return file.status === 'modified' || file.status === 'added';
  if (file.status !== 'modified' || typeof file.patch !== 'string') return false;
  const changed = file.patch.split('\n').filter((line) => /^[+-]/.test(line));
  return changed.length > 0 && changed.every((line) => rule.test(line));
}

/** The pull request's files with their patches, or undefined when GitHub cannot say. */
function changedFiles(repository, number) {
  const fields = '.[] | {filename, status, patch, previous_filename}';
  const result = spawnSync(
    'gh',
    ['api', '--paginate', `repos/${repository}/pulls/${number}/files?per_page=100`, '--jq', fields],
    { encoding: 'utf8', maxBuffer: MAX_RESPONSE_BYTES },
  );
  if (result.status !== 0) {
    process.stderr.write(`gh api failed: ${result.stderr || String(result.error)}\n`);
    return undefined;
  }
  try {
    const files = result.stdout
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line));
    return files.length === 0 || files.length >= FILES_API_LIMIT ? undefined : files;
  } catch {
    return undefined;
  }
}

function decide() {
  const { EVENT_NAME: event, REPOSITORY: repository, PR_NUMBER: number } = process.env;
  if (event !== 'pull_request') return `a ${event || 'unknown'} event always runs everything`;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !/^\d+$/.test(number ?? '')) {
    return 'the pull request is not known';
  }
  const files = changedFiles(repository, number);
  if (files === undefined) return 'the changed files could not be determined';
  // A rename lists its old name; a renamed release file is not release-please's work.
  const other = files.find((file) => !isReleaseChange(file) || file.previous_filename);
  if (other !== undefined) return `${other.filename} is not only release metadata`;
  return undefined;
}

const reason = decide();
const line = `release_only=${reason === undefined ? 'true' : 'false'}`;
process.stdout.write(
  `${line}${reason === undefined ? ': only release metadata changed' : `: ${reason}`}\n`,
);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
