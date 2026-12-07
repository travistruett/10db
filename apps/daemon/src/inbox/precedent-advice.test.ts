import { PrecedentChoice, type PrecedentCandidateDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { precedentAdvice } from './precedent-advice';

const candidate = (over: Partial<PrecedentCandidateDto>): PrecedentCandidateDto => ({
  programKey: 'make test',
  scope: 'copy',
  kind: 'A kind',
  examples: [],
  runs: null,
  runsHash: null,
  skips: 2,
  runCount: 7,
  taskCount: 7,
  topWorry: null,
  stoppedAtLimit: [],
  ...over,
});

const choiceFor = (over: Partial<PrecedentCandidateDto>) =>
  precedentAdvice(candidate(over)).advice.choice;

// Value: protects=which answer 10db recommends for a standing approval, and the sentence saying what the command
// does; fails_when=a command reaching past the task's copy, or one 10db can't place, is recommended Approve;
// why_new=core: permissions, a pure rule table; no_claim=that a script does only what its name says.
describe('the advice on a kind of command offered as a standing approval', () => {
  it('says what a command does and where', () => {
    expect(precedentAdvice(candidate({ programKey: 'make test-frontend-e2e' })).does).toBe(
      "Runs the project's browser tests in the task's own copy.",
    );
    expect(precedentAdvice(candidate({ programKey: 'pnpm lint', scope: 'project' })).does).toBe(
      "Checks the code's style in your project folder.",
    );
    expect(
      precedentAdvice(
        candidate({ programKey: 'docker cp', examples: ['docker cp seed.sql dev-db:/tmp/'] }),
      ).does,
    ).toBe("Copies files into running Docker containers, such as your shared dev stack's.");
  });

  it.each([
    'make test-frontend-e2e',
    'make -C web build',
    'make lint typecheck',
    'npm run typecheck',
    'pnpm exec eslint',
    'cargo test',
    'pytest tests/test_deploy.py',
    'scripts/format.sh',
  ])('recommends Approve for the everyday check %s', (programKey) => {
    expect(choiceFor({ programKey, runs: 'web/Makefile: x\n\trm -rf dist && tsc' })).toBe(
      PrecedentChoice.Approve,
    );
  });

  it.each([
    'docker cp',
    'docker compose',
    'ssh build-box',
    'curl https://example.com',
    'psql app',
    'git push',
    'make deploy',
    'make test-db-reset',
    'make lint ship',
    'pnpm dlx',
    'node scripts/x.js',
    'python3',
    'frobnicate all',
  ])('recommends Keep Skipping for %s', (programKey) => {
    expect(choiceFor({ programKey })).toBe(PrecedentChoice.KeepSkipping);
  });

  it.each<Partial<PrecedentCandidateDto>>([
    { stoppedAtLimit: ['Reading Secrets'] },
    { runs: 'Makefile: test\n\tdocker compose exec api pytest' },
    { runs: 'Makefile: test\n\trm -rf ~/cache && vitest' },
    { examples: ['make test TARGET=production'] },
    { examples: ['make test BASE_URL=https://app.example.com'] },
  ])('recommends Keep Skipping for a test run with %o', (over) => {
    expect(choiceFor(over)).toBe(PrecedentChoice.KeepSkipping);
  });
});
