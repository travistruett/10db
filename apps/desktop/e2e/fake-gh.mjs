#!/usr/bin/env node
// A stand-in for the GitHub CLI, for the e2e's daemon (`TENDB_GH_PATH`). It answers what the daemon's
// pull-request delivery reads and writes for one repository, acme/widgets, whose "GitHub" is a bare git
// repository on disk (`bare` in the state file, reached through fake-ssh.mjs). Every call is a new process, so the one pull request lives in
// the file `E2E_FAKE_GH_STATE`, which the spec seeds with `{ "bare": "<path>" }`.
//
// The pull request's checks follow the branch, so nothing outside the daemon's own calls drives them:
// the required check `build` fails while the branch tip is the one the pull request was opened on, and
// passes once a commit has been pushed to the branch (the daemon's CI fix). With checks green, auto-merge
// squash-merges into the bare repository on the next read.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const REPO = 'acme/widgets';
const PR_URL = `https://github.com/${REPO}/pull/1`;
const STATE_FILE = process.env.E2E_FAKE_GH_STATE;
const FAILED_RUN = { run: 1001, job: 2001 };
const PASSED_RUN = { run: 1002, job: 2002 };

const args = process.argv.slice(2);

function say(text) {
  process.stdout.write(`${text}\n`);
}

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function readState() {
  if (STATE_FILE === undefined) fail('fake gh: E2E_FAKE_GH_STATE is not set');
  return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
}

function writeState(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state));
}

/** The value after a flag, or undefined. */
function flag(...names) {
  for (const name of names) {
    const at = args.indexOf(name);
    if (at !== -1) return args[at + 1];
  }
  return undefined;
}

function git(state, ...gitArgs) {
  const identity = {
    GIT_AUTHOR_NAME: 'GitHub',
    GIT_AUTHOR_EMAIL: 'noreply@github.com',
    GIT_COMMITTER_NAME: 'GitHub',
    GIT_COMMITTER_EMAIL: 'noreply@github.com',
  };
  return execFileSync('git', ['--git-dir', state.bare, ...gitArgs], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH ?? '', ...identity },
  }).trim();
}

/** The tip of a branch in the bare repository, or undefined when the branch is not there. */
function tipOf(state, branch) {
  try {
    return git(state, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`);
  } catch {
    return undefined;
  }
}

const checksGreen = (state) => {
  const tip = tipOf(state, state.pr.head);
  return tip !== undefined && tip !== state.pr.firstHead;
};

/** Whether the branch merges into its base without a conflict. */
function mergesCleanly(state) {
  try {
    git(
      state,
      'merge-tree',
      '--write-tree',
      tipOf(state, state.pr.base),
      tipOf(state, state.pr.head),
    );
    return true;
  } catch {
    return false;
  }
}

/** Auto-merge as GitHub does it: once the checks are green, the pull request is squash-merged. */
function settle(state) {
  const pr = state.pr;
  if (pr === undefined || pr.state !== 'OPEN' || !pr.autoMerge || !checksGreen(state)) return state;
  const tip = tipOf(state, pr.head);
  const baseTip = tipOf(state, pr.base);
  if (tip === undefined || baseTip === undefined) return state;
  const sha = git(state, 'commit-tree', `${tip}^{tree}`, '-p', baseTip, '-m', pr.title);
  git(state, 'update-ref', `refs/heads/${pr.base}`, sha);
  pr.state = 'MERGED';
  pr.mergedAt = new Date().toISOString();
  pr.mergeSha = sha;
  pr.mergedHead = tip;
  writeState(state);
  return state;
}

function rollupEntry(state) {
  const green = checksGreen(state);
  const ids = green ? PASSED_RUN : FAILED_RUN;
  return {
    __typename: 'CheckRun',
    name: 'build',
    status: 'COMPLETED',
    conclusion: green ? 'SUCCESS' : 'FAILURE',
    detailsUrl: `https://github.com/${REPO}/actions/runs/${ids.run}/job/${ids.job}`,
    completedAt: new Date().toISOString(),
  };
}

function prView(state, fields) {
  const pr = state.pr;
  const tip = tipOf(state, pr.head);
  const green = checksGreen(state);
  const merged = pr.state === 'MERGED';
  const all = {
    url: PR_URL,
    number: pr.number,
    state: pr.state,
    isDraft: false,
    baseRefName: pr.base,
    headRefName: pr.head,
    body: pr.body,
    title: pr.title,
    statusCheckRollup: [rollupEntry(state)],
    headRefOid: merged ? pr.mergedHead : tip,
    mergeStateStatus: merged ? 'UNKNOWN' : green ? 'CLEAN' : 'BLOCKED',
    mergeable: merged || mergesCleanly(state) ? 'MERGEABLE' : 'CONFLICTING',
    reviewDecision: '',
    autoMergeRequest: pr.autoMerge ? { mergeMethod: 'SQUASH' } : null,
    mergedAt: merged ? pr.mergedAt : null,
    mergeCommit: merged ? { oid: pr.mergeSha } : null,
  };
  const wanted = fields.length === 0 ? Object.keys(all) : fields;
  return Object.fromEntries(wanted.filter((name) => name in all).map((name) => [name, all[name]]));
}

/** What a conditional read of a REST path answers: an HTTP response, as `gh api -i` prints it. */
function restBody(path) {
  if (/\/commits\/[^/]+\/check-runs/.test(path)) return { status: 200, body: { check_runs: [] } };
  if (/\/commits(\?|$)/.test(path)) return { status: 200, body: [] };
  // No pull request merged outside what a test opens.
  if (/\/pulls\?state=closed/.test(path)) return { status: 200, body: [] };
  if (/\/actions\/runs(\?|$)/.test(path)) return { status: 200, body: { workflow_runs: [] } };
  if (/\/rules\/branches\//.test(path)) return { status: 200, body: [] };
  if (/\/protection\/required_status_checks/.test(path))
    return { status: 404, body: { message: 'Not Found' } };
  // The base branch's classic protection, where `build` is the required check.
  if (/\/branches\//.test(path))
    return {
      status: 200,
      body: { protection: { required_status_checks: { contexts: ['build'] } } },
    };
  return { status: 404, body: { message: 'Not Found' } };
}

function api() {
  const path = args.find(
    (arg, at) => at > 0 && !arg.startsWith('-') && args[at - 1] !== '-H' && args[at - 1] !== '-f',
  );
  if (args.includes('graphql')) {
    // The single-pull-request merge-queue read takes `$number`; the batched watch query holds the same field.
    if (args.join(' ').includes('$number')) {
      say(JSON.stringify({ data: { repository: { pullRequest: { isInMergeQueue: false } } } }));
    } else {
      // The batched watch query is refused, so the daemon reads the pull request one call at a time.
      say(JSON.stringify({ errors: [{ message: 'refused', extensions: { code: 'FIELD' } }] }));
    }
    return;
  }
  if (path === 'user') {
    say(args.includes('.login') ? 'octocat' : '583231+octocat@users.noreply.github.com');
    return;
  }
  if (path === 'rate_limit') fail('HTTP 404: Not Found', 1);
  if (path === `repos/${REPO}`) {
    say(JSON.stringify({ allow_auto_merge: true }));
    return;
  }
  // Reading a pull request's checks settles an auto-merge that is due.
  const state = readState();
  if (state.pr !== undefined) settle(state);
  const answer = restBody(path ?? '');
  if (args.includes('-i')) {
    const reason = answer.status === 200 ? 'OK' : 'Not Found';
    process.stdout.write(
      `HTTP/2.0 ${answer.status} ${reason}\r\n\r\n${JSON.stringify(answer.body)}`,
    );
    if (answer.status !== 200) process.exit(1);
    return;
  }
  say(JSON.stringify(answer.body));
}

function prCreate() {
  const state = readState();
  const head = flag('--head');
  const bodyFile = flag('--body-file');
  state.pr = {
    number: 1,
    head,
    base: flag('--base'),
    title: flag('--title'),
    body: bodyFile === undefined ? '' : readFileSync(bodyFile, 'utf8'),
    // The tip the pull request was opened on: its checks fail until the branch moves past it.
    firstHead: tipOf(state, head),
    autoMerge: false,
    state: 'OPEN',
  };
  writeState(state);
  say(PR_URL);
}

function pr() {
  const sub = args[1];
  if (sub === 'create') return prCreate();
  const state = readState();
  if (state.pr === undefined) {
    if (sub === 'view') fail('no pull requests found for branch "x"');
    fail('fake gh: no pull request');
  }
  if (sub === 'view') {
    settle(state);
    const fields = (flag('--json') ?? '').split(',').filter((name) => name !== '');
    say(JSON.stringify(prView(state, fields)));
  } else if (sub === 'checks') {
    settle(state);
    const green = checksGreen(state);
    const ids = green ? PASSED_RUN : FAILED_RUN;
    say(
      JSON.stringify([
        {
          name: 'build',
          state: green ? 'SUCCESS' : 'FAILURE',
          bucket: green ? 'pass' : 'fail',
          link: `https://github.com/${REPO}/actions/runs/${ids.run}/job/${ids.job}`,
          workflow: 'ci',
          description: '',
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        },
      ]),
    );
    process.exit(green ? 0 : 1);
  } else if (sub === 'merge') {
    if (args.includes('--disable-auto')) {
      state.pr.autoMerge = false;
    } else if (args.includes('--auto')) {
      state.pr.autoMerge = true;
    } else {
      const expected = flag('--match-head-commit');
      if (expected !== undefined && expected !== tipOf(state, state.pr.head))
        fail('Head branch was modified. Review and try the merge again.');
      state.pr.autoMerge = true;
    }
    writeState(state);
    settle(readState());
  } else if (sub === 'ready') {
    // Nothing: the pull request is never a draft.
  } else if (sub === 'close') {
    state.pr.state = 'CLOSED';
    writeState(state);
  } else if (sub === 'edit') {
    const bodyFile = flag('--body-file');
    if (bodyFile !== undefined) state.pr.body = readFileSync(bodyFile, 'utf8');
    const base = flag('--base');
    if (base !== undefined) state.pr.base = base;
    writeState(state);
  } else {
    fail(`fake gh: no such command: ${args.join(' ')}`);
  }
}

function run() {
  const sub = args[1];
  if (sub === 'rerun') {
    // Refused as a token without the right would be, so the daemon starts its CI fix in the same watch
    // round; a real rerun would make it wait a second watch interval to see the same failure again.
    fail('HTTP 403: Resource not accessible by integration');
  }
  if (sub === 'view' && args.includes('--log-failed')) {
    say('build\tRun tests\tFAIL src/app.test.txt: expected 2 to equal 3');
    return;
  }
  if (sub === 'view' && args.includes('--json')) {
    const link = `https://github.com/${REPO}/actions/runs/${FAILED_RUN.run}/job/${FAILED_RUN.job}`;
    say(
      JSON.stringify({
        jobs: [{ databaseId: FAILED_RUN.job, name: 'build', conclusion: 'failure', url: link }],
      }),
    );
    return;
  }
  fail(`fake gh: no such command: ${args.join(' ')}`);
}

const [command] = args;
if (command === 'auth') {
  // `auth status` signs in; nothing else is asked of it.
} else if (command === 'api') {
  api();
} else if (command === 'pr') {
  pr();
} else if (command === 'run') {
  run();
} else {
  fail(`fake gh: no such command: ${args.join(' ')}`);
}
