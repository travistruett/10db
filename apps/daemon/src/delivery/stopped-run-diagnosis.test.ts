import { WorkstreamFailure } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { isOursToFinish } from '../team';
import { nextMove, parseDiagnosis } from './stopped-run-diagnosis';

const LISTED = ['1a2b3c4d5e feat: draw the rows (AMP-7)'];
const answer = (over: Record<string, unknown>): string =>
  JSON.stringify({ move: 'fix', why: 'The rows\nnever load.', note: 'Wait for them.', ...over });

describe('what 10db does with a stopped run', () => {
  // Value: protects=10db stops after two tries, asks nobody before it looked, and closes nothing by itself;
  // fails_when=a third try starts, a question skips its try, or a commit 10db did not list ends the work;
  // why_new=core recovery: a pure rule table; no_claim=that a real model's answer is right.
  it.each([
    ['fixes it', answer({}), 0, { do: 'try', move: 'fix', note: 'Wait for them.' }],
    ['rebuilds it', answer({ move: 'rebuild' }), 1, { do: 'try', move: 'rebuild' }],
    ['stops after two tries', answer({ move: 'rebuild' }), 2, { do: 'park', quiet: true }],
    [
      'looks for the answer in a try before it asks',
      answer({ move: 'ask', question: 'Which list?', choices: ['The old one'] }),
      0,
      { do: 'try', move: 'fix', note: expect.stringContaining('Which list?') as string },
    ],
    [
      'asks once its tries are spent',
      answer({ move: 'ask', question: 'Which list?' }),
      2,
      { do: 'park', why: 'Which list?', quiet: false },
    ],
    [
      'stops for work it listed elsewhere, naming the commit',
      answer({ move: 'elsewhere', elsewhere: '1a2b3c4d5e feat: draw the rows' }),
      0,
      { do: 'park', why: expect.stringContaining('1a2b3c4d5e') as string, quiet: true },
    ],
    [
      'goes on when the commit is not one it listed',
      answer({ move: 'elsewhere', elsewhere: 'ffffffffff done' }),
      0,
      { do: 'try', move: 'fix' },
    ],
    ['reads an answer in a code fence', `\`\`\`json\n${answer({})}\n\`\`\``, 0, { do: 'try' }],
  ])('%s', (_name, text, tries, expected) => {
    const diagnosis = parseDiagnosis(text);
    if (diagnosis === null) throw new Error('the answer was not read');
    expect(diagnosis.why).toBe('The rows never load.');
    expect(nextMove({ tries, diagnosis, elsewhere: LISTED })).toMatchObject(expected);
  });

  it.each(['', 'I think it should be rebuilt.', '{"move":"close","why":"Done.","note":""}', '{'])(
    'reads no answer in %j',
    (text) => {
      expect(parseDiagnosis(text)).toBeNull();
    },
  );

  // Value: protects=10db tries again only a stop another try can end, and leaves the builder's own to them;
  // fails_when=10db retries a refused landing, a judge's question or the builder's send-backs, or asks about the rest;
  // why_new=core recovery: a pure rule table; no_claim=which facts the runner hands it.
  it.each([
    [WorkstreamFailure.RejectedAtLimit, { redo: true, builds: true }, true],
    [WorkstreamFailure.RejectedAtLimit, { redo: false, builds: true }, false],
    [WorkstreamFailure.NothingBuilt, { redo: true, builds: true }, true],
    [WorkstreamFailure.GateFailed, { redo: false, builds: true }, true],
    [WorkstreamFailure.GateFailed, { redo: false, builds: false }, false],
    [WorkstreamFailure.RetryLimit, { redo: false, builds: true }, true],
    [WorkstreamFailure.HandoffLoop, { redo: false, builds: false }, true],
    [WorkstreamFailure.LandingRefused, { redo: true, builds: true }, false],
    [WorkstreamFailure.Blocked, { redo: true, builds: true }, false],
    [WorkstreamFailure.SessionFailed, { redo: true, builds: true }, false],
  ])('takes on %s at %o: %s', (kind, at, ours) => {
    expect(isOursToFinish({ kind }, at)).toBe(ours);
    expect(isOursToFinish({ kind, notOurs: true }, at)).toBe(false);
  });
});
