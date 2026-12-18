import { describe, expect, it } from 'vitest';
import {
  asksForMeasurement,
  DeferredProof,
  deferredProof,
  NOT_MET_NOTE,
  type AcceptanceCriterionResult,
  type AcceptanceVerdict,
} from '@10db/contracts';
import {
  AcceptanceMove,
  acceptanceMove,
  productCalls,
  readAcceptance,
  secondQuestions,
  unaskedDescription,
  unprovenResults,
} from './read';
import { proofNeedsHands } from './hands';

const A = 'adds the flag';
const B = 'prints the help';
const C = 'exits 0';
const none = new Set<string>();

const verdicts = (rs: readonly AcceptanceCriterionResult[]) => rs.map((r) => r.verdict);

describe('readAcceptance', () => {
  const read = (over: Partial<Parameters<typeof readAcceptance>[0]>) =>
    readAcceptance({
      criteria: [A, B, C],
      accepted: none,
      first: null,
      second: null,
      judgeable: null,
      desk: null,
      product: null,
      firstFloor: 0.8,
      secondFloor: 0.7,
      measurements: null,
      ...over,
    });

  it('settles met on the first call and sends the rest to the second', () => {
    const first = { [A]: 0.9, [B]: 0.6, [C]: 0.1 };
    expect(secondQuestions([A, B, C], none, first, 0.8)).toEqual([B, C]);
    const out = read({ first, second: { [B]: 0.75, [C]: 0.1 } });
    expect(verdicts(out)).toEqual(['met', 'met', 'not_met']);
    expect(out[2]?.note).toBe(NOT_MET_NOTE);
  });

  it('reads the second at its floor: met, not met, or unclear between', () => {
    const out = read({ first: {}, second: { [A]: 0.7, [B]: 0.3, [C]: 0.5 } });
    expect(verdicts(out)).toEqual(['met', 'not_met', 'unclear']);
  });

  it('reads not met only for a criterion the change can be judged on; otherwise unclear', () => {
    const second = { [A]: 0.05, [B]: 0.05, [C]: 0.9 };
    const out = read({ first: {}, second, judgeable: { [A]: 0.9, [B]: 0.25, [C]: 0.1 } });
    expect(verdicts(out)).toEqual(['not_met', 'unclear', 'met']);
    expect(out[1]?.note).toBe("can't be judged from the change");
    expect(verdicts(read({ first: {}, second, judgeable: { [A]: 0.7, [B]: 0.7 } }))).toEqual([
      'not_met',
      'not_met',
      'met',
    ]);
  });

  it('sets a standing on a criterion nothing can prove or only the builder can settle, and on no other', () => {
    const flaky = 'the suite is no longer flaky';
    const standings = (out: readonly AcceptanceCriterionResult[]) => out.map((r) => r.standing);
    const second = { [A]: 0.05, [B]: 0.5, [C]: 0.5 };
    // A pattern criterion is unprovable whatever the judge says.
    const byPattern = read({ criteria: [flaky], first: {}, second: { [flaky]: 0.05 } });
    expect(standings(byPattern)).toEqual(['unprovable']);
    expect(verdicts(byPattern)).toEqual(['not_met']);
    // Unclear because it can't be judged, and the builder at a desk couldn't judge it better.
    const cantJudge = {
      first: {},
      second: { [A]: 0.05, [B]: 0.05, [C]: 0.9 },
      judgeable: { [A]: 0.9, [B]: 0.1, [C]: 0.9 },
    };
    expect(standings(read({ ...cantJudge, desk: { [B]: 0.1 } }))).toEqual([
      undefined,
      'unprovable',
      undefined,
    ]);
    // The same, with the builder able to judge it better: no standing, so it is sent back as before.
    expect(standings(read({ ...cantJudge, desk: { [B]: 0.9 } }))).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Unclear and a product call: a standing. Not met and a product call: none.
    const product = read({ first: {}, second, product: { [A]: 0.9, [B]: 0.1, [C]: 0.9 } });
    expect(verdicts(product)).toEqual(['not_met', 'unclear', 'unclear']);
    expect(standings(product)).toEqual([undefined, undefined, 'product_call']);
    // A missing answer sets nothing.
    expect(standings(read(cantJudge))).toEqual([undefined, undefined, undefined]);
  });

  it('never makes a product call of a criterion only the builder can try or that is checked later', () => {
    const device = 'On your device: the greeting fits the screen';
    const later = 'the suite stays under 5 s over the next ~300 CI runs';
    const checks = 'the pull request checks pass';
    const criteria = [A, device, later, checks];
    const out = readAcceptance({
      criteria,
      accepted: none,
      first: {},
      second: Object.fromEntries(criteria.map((c) => [c, 0.5])),
      judgeable: null,
      desk: null,
      product: Object.fromEntries(criteria.map((c) => [c, 0.9])),
      firstFloor: 0.8,
      secondFloor: 0.7,
      measurements: null,
    });
    expect(out.map((r) => r.standing)).toEqual(['product_call', undefined, undefined, undefined]);
  });

  it('counts an accepted criterion as met and never asks about it', () => {
    expect(secondQuestions([A, B], new Set([A]), null, 0.8)).toEqual([B]);
    const out = read({ accepted: new Set([A]), first: {}, second: { [B]: 0.1, [C]: 0.1 } });
    expect(out[0]).toEqual({ criterion: A, verdict: 'met', note: 'accepted by the builder' });
  });

  it('sends everything unaccepted to the second when the first gave no answer, and leaves it unread when neither did', () => {
    expect(secondQuestions([A, B], none, null, 0.8)).toEqual([A, B]);
    expect(verdicts(read({}))).toEqual(['unread', 'unread', 'unread']);
    expect(verdicts(read({ first: { [A]: 0.95, [B]: 0.95, [C]: 0.95 } }))).toEqual([
      'met',
      'met',
      'met',
    ]);
    expect(verdicts(read({ first: { [A]: 0.95, [B]: 0.2, [C]: 0.95 } }))).toEqual([
      'met',
      'unread',
      'met',
    ]);
  });

  it('clamps a floor under one half to one half', () => {
    expect(secondQuestions([A], none, { [A]: 0.55 }, 0.1)).toEqual([]);
    expect(secondQuestions([A], none, { [A]: 0.45 }, 0.1)).toEqual([A]);
    const out = read({ first: {}, second: { [A]: 0.55, [B]: 0.45, [C]: 0.5 }, secondFloor: 0.1 });
    expect(verdicts(out)).toEqual(['met', 'not_met', 'met']);
  });
});

describe('a criterion that asks for a measurement', () => {
  const spawns = 'the PR shows lsof and ps spawns per minute before and after';
  const quarter = 'the after is at most a quarter of the before';

  it('is told apart from one about behaviour', () => {
    for (const criterion of [
      spawns,
      quarter,
      'before/after timings show the scan is faster',
      'the pull request records the bundle sizes',
      'the import finishes in under 5 seconds',
      'the PR states the spawn count before and after',
      'the PR shows the bundle size before and after',
      'the PR includes a before and after measurement',
      'the number of spawns before and after',
    ])
      expect(asksForMeasurement(criterion), criterion).toBe(true);
    for (const criterion of [
      'before and after the migration, the timings table is rebuilt',
      'the sidebar shows the count of open tasks',
      'a token expires 7 days after signup',
      'the PR shows a screenshot before and after',
      'the pull request checks pass',
      'the PR includes a test for the rate limit',
      'the rate limit is the same before and after',
    ])
      expect(asksForMeasurement(criterion), criterion).toBe(false);
  });

  it('reads met only when the report records its values, method and place, whatever the judge said', () => {
    const read = (report: string) =>
      readAcceptance({
        criteria: [spawns, quarter],
        accepted: none,
        // The judge reads both as met on its first call.
        first: { [spawns]: 0.99, [quarter]: 0.99 },
        second: null,
        judgeable: null,
        desk: null,
        product: null,
        firstFloor: 0.8,
        secondFloor: 0.7,
        measurements: { report, ownedScope: null },
      });
    expect(verdicts(read(`Done: ${spawns}, and ${quarter}.`))).toEqual(['not_met', 'not_met']);
    const out = read(
      [
        `**Measurement:** ${spawns}.`,
        '- Values: 120/min before, 14/min after',
        '- Method: counted the spawn log over 60 s',
        '- Where: this lane, on the Mac',
        '',
        `Measurement: ${quarter}`,
        'Not measured: fs_usage needs root',
      ].join('\n'),
    );
    expect(verdicts(out)).toEqual(['met', 'not_met']);
    expect(out[1]?.note).toBe('not measured: fs_usage needs root');
    expect(unprovenResults(out, true).map((r) => r.criterion)).toEqual([quarter]);
  });
});

describe('acceptanceMove', () => {
  const rs = (...v: AcceptanceVerdict[]): AcceptanceCriterionResult[] =>
    v.map((verdict, i) => ({ criterion: `c${String(i)}`, verdict, note: '' }));
  const move = (results: AcceptanceCriterionResult[], reviewFollows: boolean, atLimit: boolean) =>
    acceptanceMove({ results, reviewFollows, atLimit });

  it('sends an unproven criterion back for proof while the budget lasts, and goes on unproven when it is spent', () => {
    expect(move(rs('met', 'not_met'), true, false)).toBe(AcceptanceMove.SendBack);
    expect(move(rs('not_met'), true, true)).toBe(AcceptanceMove.GoOnUnproven);
    expect(move(rs('unclear'), false, false)).toBe(AcceptanceMove.SendBack);
    expect(move(rs('unclear'), true, false)).toBe(AcceptanceMove.GoOn);
    expect(move(rs('met', 'unread'), false, false)).toBe(AcceptanceMove.GoOn);
    expect(move(rs('unread', 'unclear'), false, true)).toBe(AcceptanceMove.GoOnUnproven);
  });

  it('never sends back a criterion with a standing, and hands a product call to productCalls', () => {
    const results: AcceptanceCriterionResult[] = [
      { criterion: 'c0', verdict: 'unclear', note: '', standing: 'unprovable' },
      { criterion: 'c1', verdict: 'unclear', note: '', standing: 'product_call' },
    ];
    expect(move(results, false, false)).toBe(AcceptanceMove.GoOn);
    expect(productCalls(results)).toEqual([results[1]]);
    expect(move([...results, ...rs('not_met')], false, false)).toBe(AcceptanceMove.SendBack);
  });

  it('neither sends back nor asks about a criterion only the pull request or later can show', () => {
    const deferred: AcceptanceCriterionResult[] = [
      { criterion: 'the change is green on its pull request', verdict: 'not_met', note: '' },
      { criterion: 'it holds over the next ~300 CI runs', verdict: 'unclear', note: '' },
      { criterion: 'before/after production numbers show it faster', verdict: 'not_met', note: '' },
    ];
    const unprovable = [
      'passes on its first run, under load too, with no rerun',
      'the suite is no longer flaky',
      'the import holds under heavy parallel load',
      'passes on its first run with no reruns',
      'passes 20 consecutive CI runs',
    ];
    for (const criterion of unprovable) {
      expect(deferredProof(criterion)).toBe(DeferredProof.Unprovable);
      deferred.push({ criterion, verdict: 'not_met', note: '' });
    }
    for (const criterion of [
      'the first-run screen shows',
      'under the loading spinner',
      'every run of the wizard saves',
    ]) {
      expect(deferredProof(criterion)).toBeNull();
    }
    expect(move(deferred, false, false)).toBe(AcceptanceMove.GoOn);
    expect(move([...deferred, ...rs('not_met')], false, true)).toBe(AcceptanceMove.GoOnUnproven);
  });

  it('still sends back a criterion that only sounds like one the pull request or later settles', () => {
    for (const criterion of [
      'the pass passes the pull request URL to the card',
      'the pass opens a pull request with the task title',
      'create passes the PR number to the API',
      'the loop iterates over the next page of results until the cursor is empty',
      'it retries over the next candidate model',
      'before and after the migration, the timings table is rebuilt',
      'a token expires 7 days after signup',
      // A lane measures these itself, before its change and after it.
      'before/after measurements show it faster',
      'the PR gives spawn numbers before and after',
    ]) {
      expect(move([{ criterion, verdict: 'not_met', note: '' }], false, false)).toBe(
        AcceptanceMove.SendBack,
      );
    }
  });

  it('leaves a criterion only the builder can prove to the checklist at landing, never sending it back', () => {
    const hands: AcceptanceCriterionResult[] = [
      { criterion: 'the picker works on a real device', verdict: 'not_met', note: '' },
    ];
    expect(move(hands, true, false)).toBe(AcceptanceMove.GoOn);
    const mixed = [...hands, ...rs('not_met')];
    expect(move(mixed, true, false)).toBe(AcceptanceMove.SendBack);
    expect(move(mixed, true, true)).toBe(AcceptanceMove.GoOnUnproven);
    const unclearHands: AcceptanceCriterionResult[] = [
      { criterion: 'it works on the host', verdict: 'unclear', note: '' },
    ];
    expect(move(unclearHands, true, false)).toBe(AcceptanceMove.GoOn);
  });
});

describe('proofNeedsHands', () => {
  it('names what to do for a device, the host or a sign-in, and nothing for a criterion a session can prove', () => {
    expect(proofNeedsHands('the picker works on a real device')).toBe(
      'Try it on your device, then check that: the picker works on a real device',
    );
    expect(proofNeedsHands('the build runs on the host')).toContain('Run it on your Mac');
    expect(proofNeedsHands('a user signed in to Linear sees the issue')).toContain('Sign in');
    expect(proofNeedsHands('the sign-in page shows an error for a bad password')).toBeNull();
    expect(proofNeedsHands('the import finishes in a live run')).toContain('live app');
    expect(proofNeedsHands('errors in production builds are not logged')).toBeNull();
    // A timing under a live run is read off the clock in a lane, and what waits for later is never the builder's.
    expect(proofNeedsHands('the import finishes in under 5 seconds in a live run')).toBeNull();
    expect(proofNeedsHands('it is green on its pull request on the host')).toBeNull();
    // A time the builder is to see on screen is theirs to try, not a measurement a lane takes.
    expect(proofNeedsHands('in a live run the toast stays for 2 seconds')).toContain('live app');
    expect(proofNeedsHands('adds the flag')).toBeNull();
  });

  it('puts the wordings the sweep used to chase in the builder’s hands', () => {
    for (const criterion of [
      'By hand in Chromium and WebKit, the pill shows',
      'With 4 lanes busy on this Mac, the PR shows measured load',
      'a live session has run on it',
      'The lc4 Codex live case has been run once and its result is in the PR',
      'The published release carries the new binary',
    ])
      expect(proofNeedsHands(criterion), criterion).not.toBeNull();
    expect(proofNeedsHands('the Chromium flag is passed to the e2e runner')).toBeNull();
  });
});

describe('where an open criterion is placed', () => {
  const read = (criteria: string[], over: Partial<Parameters<typeof readAcceptance>[0]> = {}) =>
    readAcceptance({
      criteria,
      accepted: none,
      first: {},
      second: Object.fromEntries(criteria.map((c) => [c, 0.05])),
      judgeable: null,
      desk: null,
      product: null,
      firstFloor: 0.8,
      secondFloor: 0.7,
      measurements: null,
      ...over,
    });

  it('classes a table criterion, a confident outside answer and a drafted line, and leaves code alone', () => {
    const spec = 'The brainstorm-chat spec gives the count caps';
    const process = 'Run the related checks, type checks, lint and independent review';
    const hands = 'By hand in Chromium and WebKit, the pill shows';
    const code = 'adds the flag';
    const judged = 'the nightly job is scheduled by the platform';
    const report = `Checklist: ${spec} :: Open the spec and compare the caps.`;
    const out = read([spec, process, hands, code, judged], {
      repo: { [code]: 0.9, [judged]: 0.1 },
      measurements: { report, ownedScope: null },
    });
    expect(out.map((r) => r.class)).toEqual(['outside', 'void', 'builder', undefined, 'outside']);
    expect(out[0]?.drafted).toBe('Open the spec and compare the caps.');
    expect(out[1]?.drafted).toBeUndefined();
    // No answer to the repository question keeps a criterion as code.
    expect(read([judged]).map((r) => r.class)).toEqual([undefined]);
    // The process and the outside ones are never unproven; the code one is.
    expect(unprovenResults(out, false).map((r) => r.criterion)).toEqual([code]);
  });
});

describe('unaskedDescription', () => {
  it('has nothing to say for a reading that is only a likelihood, so the card shows no empty line', () => {
    expect(
      unaskedDescription("The change may do something the task didn't ask for (0.97)."),
    ).toBeNull();
    expect(unaskedDescription("The change may do something the task didn't ask for.")).toBeNull();
    expect(unaskedDescription('It also logs the name.')).toBe('It also logs the name.');
    expect(unaskedDescription(null)).toBeNull();
  });
});
