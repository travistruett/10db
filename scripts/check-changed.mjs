#!/usr/bin/env node
// The changed-packages check: format, lint with the type check (one whole-repo `vp check`), tests and
// drift of the workspace packages a diff touches, with tests widened to the packages that depend on them. 10db runs it
// after each implement step in place of `make gate` (the project's changedCheckCommand is
// `make check-changed`); the ship gate still runs the full `make gate` before the push.
//
// The diff is everything since the branch left its base, uncommitted and untracked files included.
// A file the sandbox will not let it stat counts only when a commit or the index changes it.
// The base is the merge-base with origin/main, else the upstream branch, else main. With no base,
// or with a changed file this script cannot place in a package or a docs-like path (a root config,
// the lockfile, the gate script, CI), it runs the full gate: it never narrows what it cannot place.
//
// --precheck is the pre-check 10db runs in place of the gate when the pull request's base has
// required checks on GitHub (`make precheck`): format of the changed files, one `vp check` (lint and
// type check, whole repo) when a source file changed, drift of the changed packages, knip (whole
// repo, a few seconds) and, for a change outside the packages or to a file they read, the repo rule
// tests (all of tests/repo, about a minute), with no other tests, Rust checks or e2e. A change only
// in a package's source runs no tests. Where it cannot place a file, or has no base, it runs those
// steps over every package instead of the gate: it never runs scripts/gate.sh. CI runs every test.
//
// Each step's output is printed and goes to .gate/<step>.log, and each failing step gets a line
// naming the command that reruns it and its log, as the gate's do, which 10db reads to brief a fix
// session and to rerun failing tests ("FAILED test: pnpm exec vitest run … (log .gate/test.log)").
// Those lines come just before the summary line, in the end of the output 10db keeps.
//
// Usage:
//   node scripts/check-changed.mjs                  run the check
//   node scripts/check-changed.mjs --precheck       run the pre-check (knip and the repo rule tests; no other tests, Rust or e2e)
//   node scripts/check-changed.mjs --plan [--precheck] [-- file…]
//                                                    print the plan as JSON and run nothing; the
//                                                    files replace the git diff
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  globSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/**
 * Paths outside every package whose change cannot break a package: docs and tooling prose, and
 * GitHub's Markdown and issue templates. A workflow is not one of them.
 */
const LIGHT_OUTSIDE = [
  /^docs\//,
  /^spikes\//,
  /^\.claude\//,
  /^\.codex\//,
  /^[^/]+\.md$/,
  /^\.github\/.*\.md$/,
  /^\.github\/ISSUE_TEMPLATE\//,
];
/** …and the scripts, except the gate itself, which is what a changed-packages check stands in for. */
const SCRIPT_OUTSIDE = /^scripts\/(?!gate\.sh$)/;
/** The Tauri shell: a change there also runs the Rust checks, as the gate's rust step does. */
const RUST_DIR = 'apps/desktop/src-tauri/';
/**
 * Files inside a package that the repo rule tests (tests/repo) read or run, so a change to one also
 * runs them: every manifest, Markdown file (AGENTS.md, CLAUDE.md, cited decisions), env file and
 * vitest or vite config, named ones such as vitest.delivery.config.ts too; the Tauri shell's config and Cargo files; the apps' e2e and scripts folders;
 * and the daemon tests that git-hook-variables.test.ts runs. Keep this in step with tests/repo. The rules
 * that scan all daemon source (card deciders, checkout reads, card changes) are left to CI.
 */
const READ_BY_REPO_TESTS = [
  /(^|\/)package\.json$/,
  /\.md$/,
  /(^|\/)\.env[^/]*$/,
  /(^|\/)(vitest|vite)(\.[^/.]+)*\.config\.[cm]?[jt]s$/,
  /^apps\/desktop\/src-tauri\//,
  /^apps\/[^/]+\/(e2e|scripts)\//,
  /^apps\/daemon\/(test|src\/git|src\/watcher)\//,
  // agent-docs.test.ts's 'has no grab-bag modules'.
  /^(apps|packages)\/(.*\/)?(utils|helpers|misc|common)\.tsx?$/,
  // agent-docs.test.ts's 'draws the Inbox's card buttons through CardActions'.
  /^apps\/desktop\/src\/views\/inbox\/[^/]+\.tsx$/,
  // claude-tools-reviewed.test.ts reads the pin, the reviewed version and the listing.
  /^apps\/daemon\/src\/environment\/agent-pins\.ts$/,
  /^apps\/daemon\/src\/guard\/reviewed-tools(\.ts|\.listing\.json)$/,
  // governance.test.ts holds the daemon's version at the manifest's.
  /^apps\/daemon\/src\/version\.ts$/,
];

/**
 * Root files the repo rule tests read and no package builds from; keep in step with tests/repo. A
 * change to one runs the repo rule tests, not every package. A root file not listed here cannot be
 * placed, so it runs every package's checks, the repo rule tests among them.
 */
const ROOT_READ_BY_REPO_TESTS = [
  /^lefthook\.yml$/,
  /^renovate\.json$/,
  /^release-please-config\.json$/,
  /^\.release-please-manifest\.json$/,
  /^commitlint\.config\.js$/,
];

/**
 * `.env*` files, which the gate and lane sandboxes deny reading. The formatter stats every path it is
 * named before it applies its ignore list, so naming one fails the format step with EPERM, and git
 * lists one as changed when it cannot stat it.
 */
const SANDBOX_DENIED = /(^|\/)\.env[^/]*$/;

/**
 * @typedef {{ name: string, dir: string, deps: string[], scripts: string[] }} Pkg
 * @param {string} dir
 * @returns {Pkg[]}
 */
function workspacePackages(dir) {
  const manifests = globSync(
    ['apps/*/package.json', 'packages/*/package.json', 'tests/*/package.json'],
    {
      cwd: dir,
    },
  ).sort();
  const raw = manifests.map((path) => {
    const json = JSON.parse(readFileSync(join(dir, path), 'utf8'));
    return {
      name: String(json.name),
      dir: path.slice(0, -'/package.json'.length),
      deps: Object.keys({
        ...json.dependencies,
        ...json.devDependencies,
        ...json.optionalDependencies,
      }),
      scripts: Object.keys(json.scripts ?? {}),
    };
  });
  const names = new Set(raw.map((p) => p.name));
  return raw.map((p) => ({ ...p, deps: p.deps.filter((d) => names.has(d)) }));
}

/** @param {Pkg[]} packages @param {Set<string>} start the names to widen to every dependent */
function withDependents(packages, start) {
  const out = new Set(start);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of packages) {
      if (!out.has(p.name) && p.deps.some((d) => out.has(d))) {
        out.add(p.name);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * What to run for these changed files (repo-relative, still present or deleted).
 * @param {string[]} files
 * @param {Pkg[]} packages
 * @param {boolean} [precheck] plan the pre-check: knip and, for a file the repo rule tests read, tests/repo; no other tests and no Rust
 */
function planFor(files, packages, precheck = false) {
  /** @type {Set<string>} */
  const changed = new Set();
  /** @type {string[]} */
  const outside = [];
  /** @type {string[]} */
  const unplaced = [];
  let rust = false;
  let readByRepoTests = false;
  for (const file of files) {
    const owner = packages.find((p) => file.startsWith(`${p.dir}/`));
    if (owner) {
      changed.add(owner.name);
      if (file.startsWith(RUST_DIR)) rust = true;
      if (READ_BY_REPO_TESTS.some((re) => re.test(file))) readByRepoTests = true;
    } else if (
      LIGHT_OUTSIDE.some((re) => re.test(file)) ||
      SCRIPT_OUTSIDE.test(file) ||
      ROOT_READ_BY_REPO_TESTS.some((re) => re.test(file))
    ) {
      outside.push(file);
    } else {
      unplaced.push(file);
    }
  }
  if (unplaced.length > 0) {
    return {
      full: true,
      reason: `not in a package: ${unplaced.join(', ')}`,
      files,
      ...(precheck ? { precheck } : {}),
    };
  }
  // The repo rule tests read docs, scripts, the agent files, some root files and some package files,
  // so they run for those, and for a change to themselves.
  const testSeed = new Set(changed);
  const repoChecks = packages.find((p) => p.dir === 'tests/repo');
  const runsRepoTests =
    repoChecks !== undefined &&
    (outside.length > 0 || readByRepoTests || changed.has(repoChecks.name));
  if (!precheck && runsRepoTests && repoChecks) testSeed.add(repoChecks.name);
  const affected = withDependents(packages, new Set([...changed, ...testSeed]));
  const byName = (/** @type {Set<string>} */ set) =>
    packages.filter((p) => set.has(p.name)).map((p) => p.dir);
  return {
    full: false,
    reason: null,
    files,
    changed: byName(changed),
    affected: byName(affected),
    outside,
    rust: rust && !precheck,
    ...(precheck
      ? {
          precheck,
          // knip reads the whole repo, so any change can leave an unused export.
          knip: files.length > 0,
          repoTests: runsRepoTests,
        }
      : {}),
    format: files.filter((f) => !SANDBOX_DENIED.test(f)),
    drift: packages
      .filter((p) => changed.has(p.name) && p.scripts.includes('drift'))
      .map((p) => p.name),
    typecheck: packages
      .filter((p) => affected.has(p.name) && p.scripts.includes('typecheck'))
      .map((p) => p.name),
  };
}

/** @param {string[]} args @param {boolean} [allowFail] */
function git(args, allowFail = false) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    if (allowFail) return null;
    throw error;
  }
}

/**
 * The paths a git command given -z lists, split on NUL and not trimmed, so a name keeps a leading
 * or trailing space.
 * @param {string[]} args
 */
function gitPaths(args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

/**
 * The merge-base with the first of origin/main, upstream and main that exists; null when none.
 * origin/main comes first because a pushed branch's upstream is often the branch itself, whose
 * merge-base is the pushed tip, not where the branch left its base.
 */
function baseRef() {
  for (const ref of ['origin/main', '@{upstream}', 'main']) {
    if (git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], true) === null) continue;
    const base = git(['merge-base', 'HEAD', ref], true);
    if (base) return base;
  }
  return null;
}

/**
 * Whether lstat sees a file: 'present'; 'gone' when it is deleted (ENOENT, ENOTDIR); 'unreadable'
 * for any other error, as for a file on the sandbox's read deny list (apps/daemon/.env.example in
 * a lane fails with EPERM).
 * @param {string} file repo-relative
 * @returns {'present' | 'gone' | 'unreadable'}
 */
function statOf(file) {
  try {
    lstatSync(join(root, file));
    return 'present';
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : 'unreadable';
  }
}

/** @param {string[]} unreadable @param {boolean} [toStderr] */
function reportSkipped(unreadable, toStderr = false) {
  if (unreadable.length === 0) return;
  const line = `check-changed: skipping what it cannot read: ${unreadable.join(', ')}`;
  if (toStderr) console.error(line);
  else console.log(line);
}

/**
 * The files changed since base: the diff against the worktree, and the untracked files. git cannot
 * compare a file it cannot lstat with the index, so the worktree diff lists every such file as
 * changed. Such a file stays only when a commit since base or the index changes it, which the
 * tree-to-tree and index diffs show without reading the worktree; a worktree edit to it could not
 * be checked here anyway. The ones dropped are returned so the caller can name them. git lists
 * the names NUL-separated, so it neither quotes nor escapes a name with a space or a non-ASCII
 * character.
 * @param {string} base
 */
function changedFiles(base) {
  const all = new Set([
    // Without rename detection, which would list only a moved file's new path and so not its old package.
    ...gitPaths(['diff', '--name-only', '--no-renames', '-z', base]),
    ...gitPaths(['ls-files', '-z', '--others', '--exclude-standard']),
  ]);
  const unreadable = [...all].filter((f) => statOf(f) === 'unreadable');
  /** @type {string[]} */
  const dropped = [];
  if (unreadable.length > 0) {
    const committed = new Set([
      ...gitPaths(['diff', '--name-only', '--no-renames', '-z', base, 'HEAD']),
      ...gitPaths(['diff', '--name-only', '--no-renames', '-z', '--cached', base]),
    ]);
    for (const file of unreadable) {
      if (committed.has(file)) continue;
      all.delete(file);
      dropped.push(file);
    }
  }
  return { files: [...all].sort(), dropped: dropped.sort() };
}

/**
 * The changed files that can be formatted and linted: those lstat can see. A deleted file drops out
 * silently. The formatter lstats every path it is named before it applies its ignore list, so one
 * unreadable path would fail the whole format step; it is skipped with one printed line, so the
 * skip stays visible. Such a file reaches here only when named after `--` or changed by a commit,
 * and then it still counts toward which packages are checked.
 * @param {string[]} files repo-relative
 */
function readableFiles(files) {
  const kept = files.filter((f) => statOf(f) === 'present');
  reportSkipped(files.filter((f) => statOf(f) === 'unreadable'));
  return kept;
}

/**
 * A step to run: its name, and the command with its arguments.
 * @typedef {{ name: string, command: string, args: string[] }} Step
 * @typedef {{ name: string, ok: boolean, seconds: number, output: string }} StepResult
 */

/**
 * Runs a step. Steps that run together hold their output, so they print one after another. A step
 * that runs alone is live: its output goes to stdout and its log as it comes, so a step that hangs
 * or is killed by a timeout still shows how far it got.
 * @param {Step} s
 * @param {boolean} live
 * @returns {Promise<StepResult>}
 */
function run(s, live) {
  const began = Date.now();
  if (live) printHeader(s);
  const log = live ? openSync(logPath(s.name), 'w') : null;
  return new Promise((done) => {
    const child = spawn(s.command, s.args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const take = (/** @type {Buffer | string} */ chunk) => {
      const text = String(chunk);
      output += text;
      if (log === null) return;
      process.stdout.write(text);
      writeSync(log, text);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    let finished = false;
    const finish = (/** @type {boolean} */ ok) => {
      if (finished) return;
      finished = true;
      if (log !== null) closeSync(log);
      done({ name: s.name, ok, seconds: Math.round((Date.now() - began) / 1000), output });
    };
    child.on('error', (error) => {
      take(String(error));
      finish(false);
    });
    child.on('close', (code) => {
      finish(code === 0);
    });
  });
}

const LOG_DIR = '.gate';

/** Logs from an earlier run would otherwise sit beside this run's, and a skipped step leaves none. */
function clearLogs() {
  rmSync(join(root, LOG_DIR), { recursive: true, force: true });
  mkdirSync(join(root, LOG_DIR));
}

/**
 * The name a step has in its log's file and its FAILED line, which allows no space.
 * @param {string} name
 */
function logName(name) {
  return name.replace(/[^\w.-]+/g, '-');
}

/** @param {string} name */
function logPath(name) {
  return join(root, LOG_DIR, `${logName(name)}.log`);
}

/** @param {Step} s */
function printHeader(s) {
  console.log(`\n▶ ${s.name}: ${[s.command, ...s.args].join(' ')}`);
}

/**
 * Prints a step's result. A held step's output and log are written here; a live step wrote both as
 * it ran, and prints a line break first if its output did not end with one.
 * @param {StepResult} r @param {Step} s @param {boolean} live
 */
function report(r, s, live) {
  if (live) {
    if (r.output !== '' && !r.output.endsWith('\n')) process.stdout.write('\n');
  } else {
    writeFileSync(logPath(r.name), r.output);
    printHeader(s);
    process.stdout.write(r.output === '' || r.output.endsWith('\n') ? r.output : `${r.output}\n`);
  }
  console.log(`${r.ok ? '✔' : '✘'} ${r.name} (${String(r.seconds)}s)`);
}

/**
 * Runs the steps together and reports each in order; returns those that failed. One step alone
 * runs live; several hold their output, so theirs do not interleave.
 * @param {Step[]} steps
 * @returns {Promise<Step[]>}
 */
async function runTogether(steps) {
  const live = steps.length === 1;
  const results = await Promise.all(steps.map((s) => run(s, live)));
  steps.forEach((s, i) => {
    const r = results[i];
    if (r) report(r, s, live);
  });
  return steps.filter((_, i) => results[i]?.ok === false);
}

/** @returns {Step} the gate's knip step: whole-repo, a few seconds, a cache hit on an unchanged tree */
function knipStep() {
  return { name: 'knip', command: 'pnpm', args: ['exec', 'vp', 'run', 'knip'] };
}

/** @returns {Step} the repo rule tests, all of tests/repo, a cache hit on an unchanged tree */
function repoTestsStep() {
  return {
    name: 'repo rules',
    command: 'pnpm',
    args: ['exec', 'vp', 'run', 'repo-tests'],
  };
}

/**
 * The pre-check where the diff cannot be narrowed: format, `vp check` (lint and type check) and drift
 * over every package, as the gate's steps of those names run them, and never scripts/gate.sh.
 * @param {string} reason
 */
async function runPrecheckEverywhere(reason) {
  console.log(`check-changed: pre-check over every package (${reason})`);
  const began = Date.now();
  clearLogs();
  const pnpmRun = (/** @type {string} */ name) => ({
    name,
    command: 'pnpm',
    args: ['run', name === 'format' ? 'format:check' : name],
  });
  // The repo rule tests run alone, so their output streams to the log as they run, and their git
  // fixtures and deadlines are not shared with lint. Drift regenerates files in the tree, so it runs
  // after the reads of the tree. The type-aware lint holds a whole-repo program, so it runs after
  // the cheap reads, not beside them.
  const failed = await runTogether([pnpmRun('format'), knipStep()]);
  failed.push(...(await runTogether([pnpmRun('lint')])));
  failed.push(...(await runTogether([repoTestsStep()])));
  failed.push(...(await runTogether([pnpmRun('drift')])));
  finish(failed, began);
}

/**
 * Past this a step's FAILED line names the whole check instead of its own command. The format and
 * lint commands list every changed file, and one such line could push the lines of the other failing
 * steps out of the end of the output 10db keeps, and 10db would take the rest for all that failed.
 */
const FAILED_COMMAND_MAX = 200;

/** @param {Step} s */
function failedLine(s) {
  const command = [s.command, ...s.args].join(' ');
  const check = `node scripts/check-changed.mjs${process.argv.includes('--precheck') ? ' --precheck' : ''}`;
  const rerun = command.length > FAILED_COMMAND_MAX ? check : command;
  const name = logName(s.name);
  return `FAILED ${name}: ${rerun} (log ${LOG_DIR}/${name}.log)`;
}

/** @param {Step[]} failed @param {number} began */
function finish(failed, began) {
  const seconds = Math.round((Date.now() - began) / 1000);
  if (failed.length === 0) {
    console.log(`\nCHECK-CHANGED PASS (${String(seconds)}s)`);
  } else {
    console.log(`\n${failed.map(failedLine).join('\n')}`);
    const names = failed.map((s) => s.name).join(' ');
    console.log(`CHECK-CHANGED FAIL: ${names} (${String(seconds)}s)`);
    process.exit(1);
  }
}

/** @param {string} reason */
function runFull(reason) {
  console.log(`check-changed: running the full gate (${reason})`);
  const result = spawnSync('bash', [join(root, 'scripts/gate.sh')], {
    cwd: root,
    stdio: 'inherit',
  });
  process.exit(result.status ?? 1);
}

/**
 * Gives the cached `vp run` tasks the key of what else decides a result (scripts/tree-key.mjs: the index,
 * modes and links). A key that cannot be made is a fresh one, so nothing matches.
 */
function exportTreeKey() {
  const made = spawnSync(process.execPath, [join(root, 'scripts/tree-key.mjs')], {
    cwd: root,
    encoding: 'utf8',
  });
  const key = made.status === 0 ? made.stdout.trim() : '';
  process.env['TENDB_TREE_KEY'] = key === '' ? `unkeyed-${String(Date.now())}` : key;
}

async function main() {
  const argv = process.argv.slice(2);
  const planOnly = argv.includes('--plan');
  if (!planOnly) exportTreeKey();
  const precheck = argv.includes('--precheck');
  const dash = argv.indexOf('--');
  const packages = workspacePackages(root);
  let files;
  if (dash >= 0) {
    files = argv.slice(dash + 1);
  } else {
    const base = baseRef();
    if (base === null) {
      const reason = 'no base branch to diff against';
      if (planOnly) {
        console.log(JSON.stringify({ full: true, reason, ...(precheck ? { precheck } : {}) }));
        return;
      }
      if (precheck) return runPrecheckEverywhere(reason);
      runFull(reason);
    }
    const changed = changedFiles(base);
    files = changed.files;
    // With --plan stdout is the JSON alone.
    reportSkipped(changed.dropped, planOnly);
  }
  const plan = planFor(files, packages, precheck);
  if (planOnly) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  if (plan.full) {
    if (precheck) return runPrecheckEverywhere(plan.reason);
    runFull(plan.reason);
  }
  const began = Date.now();
  if (files.length === 0) {
    console.log('CHECK-CHANGED PASS nothing changed');
    return;
  }
  clearLogs();
  console.log(
    `check-changed: changed ${plan.changed.join(', ') || '(no package)'}; checking ${plan.affected.join(', ')}`,
  );
  const readable = readableFiles(files);
  const present = new Set(readable);
  const formatTargets = plan.format.filter((f) => present.has(f));
  const lintable = (/** @type {string} */ f) => /\.(ts|tsx|js|mjs|cjs)$/.test(f);
  // The type-aware lint reads the whole repo's types, so it runs over the whole repo whenever a source
  // file changed; the lint and the type check are one pass of `vp check`.
  const sourceChanged = readable.some(lintable) || plan.typecheck.length > 0;
  /** @type {Step[]} */
  const together = [];
  if (formatTargets.length > 0)
    together.push({
      name: 'format',
      command: 'pnpm',
      args: ['exec', 'vp', 'fmt', '--check', '--no-error-on-unmatched-pattern', ...formatTargets],
    });
  if (plan.knip) together.push(knipStep());
  // Format and knip are cheap independent reads of the tree, so they share the machine; `vp check`
  // is one whole-repo program, so it runs after them, not beside them.
  const failed = await runTogether(together);
  if (sourceChanged)
    failed.push(
      ...(await runTogether([
        {
          name: 'lint',
          command: 'pnpm',
          args: ['exec', 'vp', 'run', 'check'],
        },
      ])),
    );
  // The tests run alone, so their output streams to the log as they run; and the UI's wait timeouts
  // are tuned for a machine doing nothing else, and lint beside them made them flake. Drift
  // regenerates files in the tree, and the Rust checks build.
  /** @type {Step[]} */
  const alone = [
    ...(plan.repoTests ? [repoTestsStep()] : []),
    ...(precheck
      ? []
      : [
          {
            name: 'test',
            command: 'pnpm',
            args: [
              'exec',
              'vitest',
              'run',
              '--passWithNoTests',
              ...plan.affected.map((d) => `${d}/`),
            ],
          },
        ]),
    ...plan.drift.map((name) => ({
      name: `drift ${name}`,
      command: 'pnpm',
      args: ['--filter', name, 'run', 'drift'],
    })),
  ];
  if (
    plan.rust &&
    !process.env['GATE_SKIP_RUST'] &&
    spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status === 0
  )
    alone.push({ name: 'rust', command: 'make', args: ['-s', 'rust-check'] });
  for (const s of alone) failed.push(...(await runTogether([s])));
  finish(failed, began);
}

if (import.meta.main) await main();
