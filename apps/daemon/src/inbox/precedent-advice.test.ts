import { PrecedentChoice } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { UNREAD, type PrecedentCandidate, type PrecedentReading } from '../trust';
import { precedentAdvice } from './precedent-advice';

const candidate = (over: Partial<PrecedentCandidate>): PrecedentCandidate => ({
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
  reading: UNREAD,
  ...over,
});

const choiceFor = (over: Partial<PrecedentCandidate>) =>
  precedentAdvice(candidate(over)).advice.choice;

const read = (text: string, complete = true): PrecedentReading => ({ text, complete });

// Value: protects=which answer 10db recommends for a standing approval, and the sentence saying what the command
// does; fails_when=a command reaching past the task's copy, one 10db can't place, or one whose reading missed part
// of what it runs is recommended Approve; why_new=core: permissions, a pure rule table; no_claim=that a script does
// only what its name says.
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
    expect(choiceFor({ programKey, reading: read('web/Makefile: x\nrm -rf dist && tsc') })).toBe(
      PrecedentChoice.Approve,
    );
  });

  it('says a clean reading is clean only when 10db read all of it', () => {
    expect(precedentAdvice(candidate({ reading: read('Makefile: test\nvitest') })).advice).toEqual({
      choice: PrecedentChoice.Approve,
      reason:
        'An everyday check: 10db read all it runs, and nothing there reaches outside the project.',
    });
    expect(precedentAdvice(candidate({})).advice.reason).toContain("couldn't read what it runs");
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

  it.each<Partial<PrecedentCandidate>>([
    { stoppedAtLimit: ['Reading Secrets'] },
    { reading: read('Makefile: test\ndocker compose exec api pytest') },
    { reading: read('Makefile: test\nrm -rf ~/cache && vitest') },
    { reading: read('Makefile: test\nRUN = docker compose exec api\n$(RUN) pytest') },
    { reading: read('package.json script test: docker compose run web vitest') },
    { reading: read('Makefile: test\nvitest', false) },
    { reading: { text: null, complete: false } },
    { runs: 'Makefile: test\nvitest', reading: read('Makefile: test\nvitest\nssh box', false) },
    { examples: ['make test TARGET=production'] },
    { examples: ['make test BASE_URL=https://app.example.com'] },
  ])('recommends Keep Skipping for a test run with %o', (over) => {
    expect(choiceFor(over)).toBe(PrecedentChoice.KeepSkipping);
  });
});
