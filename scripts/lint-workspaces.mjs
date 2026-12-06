#!/usr/bin/env node
// Runs ESLint once per workspace package and once for everything outside the packages, so the
// heap follows the largest package instead of the whole repository: typed linting holds a
// TypeScript program for every package a process lints. Every run happens even after a failure;
// the exit code is non-zero when any run failed.
//
// Usage:
//   node scripts/lint-workspaces.mjs [eslint flag…]                 lint every package, then the root files
//   node scripts/lint-workspaces.mjs [eslint flag…] -- <target>…    lint these directories and files, one
//                                                                    run per package that owns a target
//                                                                    and one for the targets no package owns
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// The old-space limit, in MB, of each ESLint process. One process lints one package, so the limit
// has to cover the largest package, not their sum.
//
// Peak heap in use per run (MB), sampled every 50 ms through `--require` of a script reading
// v8.getHeapStatistics().used_heap_size, under a limit of 8192 so the garbage collector was not
// pressed; a limit makes a run collect sooner and peak lower:
//   apps/daemon 4270 (3520 under a 4096 limit; out of memory under 3072)
//   apps/desktop 4277 (2992 under a 4096 limit)
//   packages/db 1286, apps/router 775, tests/repo 373, packages/agent-skill 355,
//   packages/harness 269, root files 263, apps/site 63, packages/contracts 1008 (under 5120)
// Linting the daemon, desktop, contracts and db together in one process ran out of memory at
// Node's default 4096. The largest package needs between 3 and 3.5 GB once collection is pressed
// and about 4.3 GB when it is not, so 5120 covers it with the collector left alone. Measure again
// and update this table when a package grows by a quarter.
const LINT_HEAP_MB = 5120;

const root = new URL('..', import.meta.url).pathname;
const workspaceParents = ['apps', 'packages', 'tests'];

const packageDirs = workspaceParents.flatMap((parent) =>
  existsSync(join(root, parent))
    ? readdirSync(join(root, parent), { withFileTypes: true })
        .filter((e) => e.isDirectory() && existsSync(join(root, parent, e.name, 'package.json')))
        .map((e) => `${parent}/${e.name}`)
        .sort()
    : [],
);

function normalized(/** @type {string} */ target) {
  return target.replace(/^\.\//, '').replace(/\/+$/, '');
}

/** The package directory a target lies in or is, or null for a target outside every package. */
function ownerOf(/** @type {string} */ target) {
  const path = normalized(target);
  return packageDirs.find((dir) => path === dir || path.startsWith(`${dir}/`)) ?? null;
}

// A package with no tsconfig.json (the static site) has nothing ESLint lints, so a run over the
// whole package passes with no files; every other package still fails when its files all stop
// being linted. Named files are not a whole package: ESLint has no pattern to leave unmatched.
function packageArgs(/** @type {string} */ dir, /** @type {string[]} */ targets) {
  const wholePackage = targets.some((target) => normalized(target) === dir);
  return existsSync(join(root, dir, 'tsconfig.json')) || !wholePackage
    ? targets
    : ['--no-error-on-unmatched-pattern', ...targets];
}

/** Every package, then everything outside the packages. */
function allRuns() {
  return [
    ...packageDirs.map((dir) => ({ name: dir, args: packageArgs(dir, [dir]) })),
    {
      name: 'root files',
      args: ['.', ...packageDirs.flatMap((dir) => ['--ignore-pattern', `${dir}/**`])],
    },
  ];
}

/** One run for each package that owns a target, and one for the targets no package owns. */
function runsFor(/** @type {string[]} */ targets) {
  /** @type {Map<string, string[]>} */
  const byPackage = new Map();
  /** @type {string[]} */
  const outside = [];
  for (const target of targets) {
    const owner = ownerOf(target);
    if (owner === null) outside.push(target);
    else byPackage.set(owner, [...(byPackage.get(owner) ?? []), target]);
  }
  return [
    ...packageDirs
      .filter((dir) => byPackage.has(dir))
      .map((dir) => ({ name: dir, args: packageArgs(dir, byPackage.get(dir) ?? []) })),
    ...(outside.length > 0 ? [{ name: 'root files', args: outside }] : []),
  ];
}

const argv = process.argv.slice(2);
const dash = argv.indexOf('--');
const flags = dash < 0 ? argv : argv.slice(0, dash);
const runs = dash < 0 ? allRuns() : runsFor(argv.slice(dash + 1));

// Two runs at a time: each is held to LINT_HEAP_MB, and the largest two (about 4.3 GB each) fit a
// 4-vCPU runner's 16 GB. A run's output is held until it finishes and then printed whole, so two
// runs never interleave their lines.
const CONCURRENCY = 2;

function lint(/** @type {{ name: string, args: string[] }} */ run) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn('pnpm', ['exec', 'eslint', '--max-warnings=0', ...flags, ...run.args], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_OPTIONS: `--max-old-space-size=${String(LINT_HEAP_MB)}` },
    });
    /** @type {Buffer[]} */
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('close', (status) => {
      process.stderr.write(Buffer.concat(chunks));
      const seconds = ((Date.now() - started) / 1000).toFixed(0);
      const ok = status === 0;
      console.error(`lint ${run.name}: ${ok ? 'ok' : 'FAILED'} (${seconds}s)`);
      resolve(ok);
    });
  });
}

const failed = [];
const queue = [...runs];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let run = queue.shift(); run; run = queue.shift()) {
      if (!(await lint(run))) failed.push(run.name);
    }
  }),
);

if (failed.length > 0) {
  console.error(`lint failed in: ${failed.join(', ')}`);
  process.exit(1);
}
