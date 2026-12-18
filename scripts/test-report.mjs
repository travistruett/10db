#!/usr/bin/env node
// Writes the pull request's test report: tests added, seconds added and test lines per code line
// (docs/architecture/decisions/2026-11-06-pull-requests-report-their-test-cost.md), then the e2e
// seconds per spec file (docs/architecture/decisions/2026-12-18-the-test-report-shows-e2e-seconds-per-spec.md)
// and the e2e tests that passed only on retry (docs/architecture/decisions/2026-12-18-ci-retries-an-e2e-test-once.md).
// It compares the shards' timings with those of the newest commit on main that has every shard's,
// which can be older than the base when a run on main was cancelled. Timings it cannot read leave
// those numbers out, and it exits non-zero with no report only when git cannot give the diff. With
// no e2e report in E2E_TIMINGS_DIR the e2e section is left out.
// Usage: REPOSITORY=<owner>/<repo> TIMINGS_DIR=<dir> E2E_TIMINGS_DIR=<dir> GH_TOKEN=<token> \
//   node scripts/test-report.mjs > <body file>
// Run in the checkout of a pull request's merge commit, with full history.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildReport,
  mergeSpecSeconds,
  parseNumstat,
  parseRetriedTests,
  parseSpecSeconds,
  renderReport,
  renderRetriedTests,
  renderSetupSplit,
  renderSpecSeconds,
} from '../tests/repo/src/test-report.ts';
import { downloadTimings, mainRuns, readTimings, timingArtifacts } from './main-timings.mjs';

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/** The artifacts the gate-e2e jobs upload: Playwright's json report, not the unit shards' shape. */
const E2E_PREFIX = 'e2e-timings-';

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: MAX_OUTPUT_BYTES });
  if (result.status === 0) return result.stdout;
  process.stderr.write(`${command} ${args.join(' ')}: ${result.stderr || String(result.error)}\n`);
  return null;
}

/**
 * The run on main whose `prefix…` artifacts to compare with, when it holds `count` of them: its id
 * and commit, or null. The unit timings' prefix unless told otherwise.
 */
function findBaseline(repository, count, prefix) {
  for (const { id, head_sha: sha } of mainRuns(repository)) {
    // main can move past this pull request's base, and those commits would be charged to it.
    const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD^1']);
    if (ancestor.status !== 0) continue;
    if (timingArtifacts(repository, id, prefix) === count) return { id, sha };
  }
  return null;
}

/**
 * The seconds per spec and the retried tests of each Playwright report in `dir`, in any depth of
 * folders; a bad file is left out.
 */
function readSpecReports(dir) {
  const reports = [];
  // No artifact downloaded means no folder at all.
  if (!existsSync(dir)) return reports;
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, String(name));
    if (!statSync(path).isFile()) continue;
    try {
      const json = JSON.parse(readFileSync(path, 'utf8'));
      reports.push({ seconds: parseSpecSeconds(json), retried: parseRetriedTests(json) });
    } catch (error) {
      process.stderr.write(`${path}: ${String(error)}\n`);
    }
  }
  return reports;
}

/** Run `id`'s e2e reports, or null when the download fails. */
function downloadSpecReports(repository, id) {
  const dir = mkdtempSync(join(tmpdir(), 'main-e2e-timings-'));
  try {
    const args = ['run', 'download', String(id), '-R', repository, '-p', `${E2E_PREFIX}*`];
    const result = spawnSync('gh', [...args, '-D', dir], { encoding: 'utf8' });
    if (result.status === 0) return readSpecReports(dir);
    process.stderr.write(`gh ${args.join(' ')}: ${result.stderr || String(result.error)}\n`);
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The e2e seconds per spec section and the tests that passed only on retry, or '' when there is no
 * report. Information only: it never throws.
 */
function specSection(repository, dir) {
  try {
    const reports = readSpecReports(dir);
    if (reports.length === 0) return '';
    const found = findBaseline(repository, reports.length, E2E_PREFIX);
    const downloaded = found === null ? null : downloadSpecReports(repository, found.id);
    const baseline =
      downloaded?.length === reports.length
        ? mergeSpecSeconds(downloaded.map(({ seconds }) => seconds))
        : null;
    const seconds = renderSpecSeconds(
      mergeSpecSeconds(reports.map(({ seconds }) => seconds)),
      baseline,
    );
    return seconds + renderRetriedTests(reports.flatMap(({ retried }) => retried));
  } catch (error) {
    process.stderr.write(`e2e seconds per spec: ${String(error)}\n`);
    return '';
  }
}

const {
  REPOSITORY: repository = '',
  TIMINGS_DIR: timingsDir = '',
  E2E_TIMINGS_DIR: e2eTimingsDir = '',
} = process.env;
const current = readTimings(timingsDir);
const shards = current[0]?.shard.count;
const found = shards === undefined ? null : findBaseline(repository, shards);
const downloaded = found === null ? null : downloadTimings(repository, found.id);
const baseline = downloaded?.length === shards ? downloaded : null;
const numstat = run('git', ['diff', '-z', '--numstat', '-M', 'HEAD^1', 'HEAD']);
if (numstat === null) process.exit(1);
const moved =
  baseline === null || found === null
    ? ''
    : (run('git', ['diff', '-z', '--name-only', '--no-renames', found.sha, 'HEAD^1']) ?? '');
const diff = parseNumstat(numstat);
const report = buildReport({
  current,
  baseline,
  diff,
  movedOnMain: moved.split('\0').filter(Boolean),
});
process.stdout.write(
  renderReport(report, baseline === null ? null : (found?.sha.slice(0, 7) ?? null)),
);

/** Which commit the split's `main` numbers come from, or why it has none. */
function splitSource() {
  if (downloaded !== null && downloaded.length !== shards) {
    return `\`main\`'s run had ${String(downloaded.length)} shard timings and this pull request has ${String(shards)}, so \`main\` has no numbers.`;
  }
  if (baseline === null || found === null) return null;
  const base = run('git', ['rev-parse', 'HEAD^1'])?.trim();
  const which =
    found.sha === base
      ? "this pull request's base"
      : `the newest commit under this pull request's base with every shard's timings, not the base itself`;
  return `\`main\` here is \`${found.sha.slice(0, 7)}\`, ${which}.`;
}

const split = renderSetupSplit(current, baseline, diff);
if (split !== '') {
  const source = splitSource();
  process.stdout.write(source === null ? split : `${split}\n${source}\n`);
}

process.stdout.write(specSection(repository, e2eTimingsDir));
