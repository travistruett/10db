import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { OnboardingState, ProjectFileActions, ProjectId } from '@10db/contracts';
import { createStore, findOpenByFoldKey, getProject, openDatabase } from '@10db/db';
import { z } from 'zod';
import { flagCard, onboardingCardInput, withdrawCard } from '../src/inbox';
import { readRecord, runDto, writeRecord } from '../src/onboarding';

/**
 * Leaves a project's onboarding run as one that proved its app, with a picture and its Inbox item, for the
 * end-to-end flow: the e2e daemon runs no browser, so no real run takes a picture. The run is the one the
 * daemon already made for the project, with its state, proof and picture set, written straight into the
 * database file of a daemon that is idle.
 * Usage: seed-onboarding-proof.ts <database> <json>
 */
const Seed = z.object({
  projectId: ProjectId,
  pictureBase64: z.string(),
  /** What the run proved; a start command that needs `make`, by default. */
  draft: ProjectFileActions.default({ app: { name: 'Start the app', command: 'make up' } }),
  /** The files the run's branch changes; beyond 10db.json, the draft can't be run in place of the file. */
  branchChanges: z.array(z.string()).default(['10db.json']),
  /** Whether the run leaves its Inbox item; a flow that only needs the proof leaves none. */
  card: z.boolean().default(true),
});

/** One commit on `base` that adds the draft's 10db.json, made with git's plumbing so no branch or folder moves. */
function draftCommit(repo: string, base: string, draft: ProjectFileActions): string {
  const scratch = mkdtempSync(join(tmpdir(), 'seed-onboarding-'));
  const git = (args: string[], input?: string, index = false): string =>
    execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      ...(input === undefined ? {} : { input }),
      env: {
        PATH: process.env['PATH'] ?? '',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_AUTHOR_NAME: '10db',
        GIT_AUTHOR_EMAIL: '10db@users.noreply.github.com',
        GIT_COMMITTER_NAME: '10db',
        GIT_COMMITTER_EMAIL: '10db@users.noreply.github.com',
        ...(index ? { GIT_INDEX_FILE: join(scratch, 'index') } : {}),
      },
    }).trim();
  try {
    const blob = git(
      ['hash-object', '-w', '--stdin'],
      `${JSON.stringify({ actions: draft }, null, 2)}\n`,
    );
    git(['read-tree', base], undefined, true);
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},10db.json`], undefined, true);
    const tree = git(['write-tree'], undefined, true);
    return git(['commit-tree', '-p', base, '-m', 'chore: add 10db.json', tree]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-onboarding-proof.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));

const db = openDatabase(databasePath);
const store = createStore(db, () => new Date());
const record = readRecord(db, seed.projectId);
if (record === null) throw new Error('the project has no onboarding run to prove');
const at = new Date().toISOString();
const project = getProject(db, seed.projectId);
const base = execFileSync('git', ['-C', project.repoPath, 'rev-parse', project.baseBranch], {
  encoding: 'utf8',
}).trim();
const proved = {
  ...record,
  sha: base,
  baseSha: base,
  draft: seed.draft,
  branchChanges: seed.branchChanges,
  tip: draftCommit(project.repoPath, base, seed.draft),
  commit: null,
  state: OnboardingState.Proved,
  endedAt: at,
  failure: null,
  wait: null,
  proof: {
    at,
    sha: record.sha ?? '0000000',
    copyName: 'amber-fox',
    route: '/',
    elapsedMs: 9_000,
    worked: {
      app: '`make up`, its own port per copy',
      signIn: 'No sign-in needed: the first page loads as it is',
      copies: 'Their own port; removed by `make copy-teardown`',
      pages: '1 found: the home page',
      cleanUp: 'Nothing left after teardown',
    },
  },
};
const picture = join(dirname(databasePath), 'onboarding', seed.projectId, 'proof.png');
mkdirSync(dirname(picture), { recursive: true });
writeFileSync(picture, Buffer.from(seed.pictureBase64, 'base64'), { mode: 0o600 });
store.write((ctx) => {
  writeRecord(ctx, proved);
  if (!seed.card) return;
  const input = onboardingCardInput(
    runDto(proved, new Date()),
    getProject(db, seed.projectId).name,
  );
  if (input === null) return;
  // A proof is a status, which would not replace the failure's open ask: the run's own raiser closes it first.
  const earlier = findOpenByFoldKey(ctx.tx, seed.projectId, input.foldKey ?? '');
  if (earlier !== undefined) withdrawCard(ctx, earlier.id);
  flagCard(ctx, input);
});
