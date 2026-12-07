import { LimitName, PrecedentChoice, type PrecedentCandidateDto } from '@10db/contracts';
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

// Value: protects=which answer 10db recommends for a standing approval, and the sentence saying what the command
// does; fails_when=a kind that runs in the project folder or reaches a container is recommended Approve, or the
// reason drops the skips or the judge's worry; why_new=core: permissions, a pure rule table, and Approve writes
// an active precedent in one click; no_claim=that a kind recommended Approve is safe, which the judge decides call
// by call.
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
    ['make test-frontend-e2e', 'copy', PrecedentChoice.Approve],
    ['make deploy', 'copy', PrecedentChoice.Approve],
    ['make test-frontend-e2e', 'project', PrecedentChoice.KeepSkipping],
    ['pnpm lint', 'project', PrecedentChoice.KeepSkipping],
    ['docker cp', 'copy', PrecedentChoice.KeepSkipping],
    ['docker-compose exec', 'copy', PrecedentChoice.KeepSkipping],
    ['podman run', 'copy', PrecedentChoice.KeepSkipping],
  ] as const)('recommends for %s in scope %s: %s', (programKey, scope, choice) => {
    expect(precedentAdvice(candidate({ programKey, scope })).advice.choice).toBe(choice);
  });

  it('keeps skipping a kind stopped at a limit, and says so first', () => {
    expect(
      precedentAdvice(candidate({ stoppedAtLimit: ['Reading Secrets', 'Sending Data Out'] }))
        .advice,
    ).toEqual({
      choice: PrecedentChoice.KeepSkipping,
      reason:
        "10db stopped a call like this at Reading Secrets, Sending Data Out in the last 30 days. It runs only in the task's own copy, so what it changes stays out of your folder. The judge skipped it 2 times in 7 runs.",
    });
  });

  it('gives where it runs, the skips and the top worry as the reason', () => {
    expect(
      precedentAdvice(candidate({ topWorry: { limit: LimitName.ReadsSecrets, p: 0.462 } })).advice
        .reason,
    ).toBe(
      "It runs only in the task's own copy, so what it changes stays out of your folder. The judge skipped it 2 times in 7 runs, most worried about Reading Secrets (46%).",
    );
    expect(precedentAdvice(candidate({ programKey: 'docker cp', skips: 0 })).advice.reason).toBe(
      "It reaches containers outside the task's copy, where a change stays. The judge let it run in all 7 runs.",
    );
    expect(precedentAdvice(candidate({ scope: 'project', skips: 1 })).advice.reason).toBe(
      'It also runs in your project folder, where a change stays. The judge skipped it once in 7 runs.',
    );
  });
});
