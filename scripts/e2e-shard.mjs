#!/usr/bin/env node
// Prints the spec files of one e2e shard, for GATE_E2E_ARGS in .github/workflows/ci.yml. Playwright's own
// `--shard` splits by test count, which left one shard twice as slow as the other; this splits by the
// seconds each file takes on CI, largest first, so the shards finish together. Every spec file lands in
// exactly one shard, listed or not: a file with no weight counts as UNWEIGHTED_FILE_SECONDS, so a stale
// number makes the split less even and never drops a spec.
// first-run.spec.ts needs a daemon with no project, so it is first in shard 1 and runs first on its worker.
// Usage: node scripts/e2e-shard.mjs <shard>/<total>
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const UNWEIGHTED_FILE_SECONDS = 30;
const FIRST_FILE = 'first-run.spec.ts';
// Median seconds per spec file over three runs of main on CI.
const FILE_SECONDS = {
  'sessions.spec.ts': 363,
  'inbox.spec.ts': 212,
  'loop.spec.ts': 206,
  'workbench.spec.ts': 168,
  'stakeholder-questions.spec.ts': 72,
  'process-per-rigor.spec.ts': 57,
  'project-trust.spec.ts': 47,
  'inbox-activity.spec.ts': 35,
  'network-hosts.spec.ts': 27,
  'see-screen.spec.ts': 18,
  'window-csp.spec.ts': 13,
};

const match = /^(\d+)\/(\d+)$/.exec(process.argv[2] ?? '');
if (match === null) {
  process.stderr.write('usage: e2e-shard.mjs <shard>/<total>\n');
  process.exit(2);
}
const shard = Number(match[1]);
const total = Number(match[2]);
if (shard < 1 || shard > total) {
  process.stderr.write(`shard ${String(shard)} is not in 1..${String(total)}\n`);
  process.exit(2);
}

const dir = join(import.meta.dirname, '..', 'apps/desktop/e2e');
const seconds = (file) => FILE_SECONDS[file] ?? UNWEIGHTED_FILE_SECONDS;
const all = readdirSync(dir).filter((name) => name.endsWith('.spec.ts'));
const files = all
  .filter((name) => name !== FIRST_FILE)
  .sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b));

const pinned = all.includes(FIRST_FILE) ? [FIRST_FILE] : [];
const loads = Array.from({ length: total }, (_, index) => (index === 0 ? seconds(FIRST_FILE) : 0));
const shards = Array.from({ length: total }, (_, index) => (index === 0 ? [...pinned] : []));
for (const file of files) {
  const lightest = loads.indexOf(Math.min(...loads));
  loads[lightest] += seconds(file);
  shards[lightest].push(file);
}
process.stdout.write(`${shards[shard - 1].map((file) => `e2e/${file}`).join(' ')}\n`);
