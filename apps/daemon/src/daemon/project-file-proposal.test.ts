import { parseProjectFile } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { createProjectFileProposer } from './project-file-proposal';

let h: DeliveryHarness;

beforeEach(() => {
  h = createDeliveryHarness();
  h.commit(
    'Makefile',
    'up:\n\tdocker compose up -d\ndev-login:\n\t./login\ncopy-teardown:\n\t./down\n',
  );
  h.git$('push', '-q', 'origin', 'main');
});
afterEach(() => {
  h.close();
});

const proposer = () =>
  createProjectFileProposer({
    git: h.git,
    gh: h.gh,
    logger: h.ctx.logger,
    dataDir: h.dataDir,
    networkEnv: () => h.ctx.networkEnv(),
    limits: h.ctx.limits,
  });
const prCreates = () => h.gh.calls.filter((call) => call.method === 'prCreate');

describe('proposing a 10db.json', () => {
  it("pushes one commit on origin's base adding the file the targets name, and opens one pull request", async () => {
    // The folder's own commit, not on origin, names a target the base lacks: it is never proposed.
    h.commit('Makefile', 'dev-up:\n\t./up\n');
    await proposer().propose(h.project, AbortSignal.timeout(30_000));
    const base = h.origin$('rev-parse', 'refs/heads/main');
    expect(h.origin$('rev-parse', 'refs/heads/10db/add-10db-json^')).toBe(base);
    expect(
      h.origin$('diff', '--name-only', base, 'refs/heads/10db/add-10db-json').split('\n'),
    ).toEqual(['10db.json']);
    expect(
      parseProjectFile(h.origin$('show', 'refs/heads/10db/add-10db-json:10db.json')).actions,
    ).toEqual({
      app: { name: 'Start the app', command: 'make up' },
      signIn: { name: 'Sign in', command: 'make dev-login' },
      teardown: { name: 'Remove the copy', command: 'make copy-teardown' },
    });
    expect(prCreates()).toHaveLength(1);
    expect(prCreates()[0]?.args).toMatchObject({
      repo: 'acme/widgets',
      base: 'main',
      head: '10db/add-10db-json',
    });
    // The checkout itself is untouched.
    expect(h.git$('status', '--porcelain')).toBe('');
    // Proposed once per checkout: a restarted daemon proposes nothing again.
    await proposer().propose(h.project, AbortSignal.timeout(30_000));
    expect(prCreates()).toHaveLength(1);
    // A checkout that lost its note finds the pull request already open and pushes nothing.
    const proposed = h.origin$('rev-parse', 'refs/heads/10db/add-10db-json');
    h.git$('update-ref', '-d', 'refs/10db/project-file-proposed');
    await proposer().propose(h.project, AbortSignal.timeout(30_000));
    expect(prCreates()).toHaveLength(1);
    expect(h.origin$('rev-parse', 'refs/heads/10db/add-10db-json')).toBe(proposed);
    expect(h.git$('cat-file', '-e', 'refs/10db/project-file-proposed')).toBe('');
  });

  it('proposes nothing once the base has a 10db.json', async () => {
    h.commit('10db.json', '{"actions":{}}\n');
    h.git$('push', '-q', 'origin', 'main');
    await proposer().propose(h.project, AbortSignal.timeout(30_000));
    expect(prCreates()).toHaveLength(0);
  });
});
