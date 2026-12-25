import { expect, it } from 'vitest';
import type { SignInRecord } from './sign-in-record';
import type { SignInRepairLedger } from './sign-in-repair-ledger';
import {
  signInFingerprint,
  signInRepairLine,
  signInRepairVerdict,
  SignInRepairVerdict as V,
} from './sign-in-repair-rule';

const FIRST = '2026-12-08T10:00:00.000Z';
const LATER = '2026-12-08T10:10:00.000Z';

const record = (over: Partial<SignInRecord> = {}): SignInRecord => ({
  problem: 'The dev login command failed (exit 1)',
  command: 'make dev-login',
  exitCode: 1,
  tail: 'No container amps-web-1',
  at: LATER,
  fingerprint: 'fp',
  repeats: 2,
  firstAt: FIRST,
  ...over,
});

const ledger = (over: Partial<SignInRepairLedger> = {}): SignInRepairLedger => ({
  fingerprints: [],
  lastStartAt: '2026-12-01T10:00:00.000Z',
  pending: null,
  notNowFor: null,
  sentUpFor: null,
  ...over,
});

const ready = {
  record: record(),
  now: LATER,
  appAnswers: true,
  dockerAnswers: true as boolean | null,
  ledger: null as SignInRepairLedger | null,
  ruleAsking: false,
  setupTaskOpen: false,
};

// Value: protects=a repeated sign-in failure starts one repair only when the stack is up and nothing
// bounds it; fails_when=a repair starts on a down stack, a timeout, a repeat, a cooled-down project or
// against the builder's Not Now; why_new=core: a rule table for a task 10db starts on its own;
// no_claim=the repair starts through the real pipeline.
it('starts a repair only when every condition holds', () => {
  const table: [string, Partial<typeof ready>, V][] = [
    ['every condition holds', {}, V.Start],
    ['no Docker used, app answers', { dockerAnswers: null }, V.Start],
    ['a repair task is open', { setupTaskOpen: true }, V.SetupOpen],
    ['the rule asks', { ruleAsking: true }, V.BuilderAsks],
    [
      'Not Now named this command',
      { ledger: ledger({ notNowFor: 'make dev-login' }) },
      V.BuilderAsks,
    ],
    [
      'Not Now named an older command',
      { ledger: ledger({ notNowFor: 'make old-login' }) },
      V.Start,
    ],
    ['the first failure', { record: record({ repeats: 1 }) }, V.NotYet],
    ['a repeat under 10 minutes', { now: '2026-12-08T10:09:59.000Z' }, V.NotYet],
    [
      'a timeout',
      { record: record({ problem: 'The dev login command did not finish in 60 seconds' }) },
      V.TimedOut,
    ],
    [
      'Docker is not allowed in Settings',
      {
        record: record({
          problem: 'The dev login needs Docker: turn on Allow Docker in Settings › Sandbox',
        }),
      },
      V.TimedOut,
    ],
    [
      'the login was stopped',
      { record: record({ problem: 'The dev login was stopped' }) },
      V.TimedOut,
    ],
    ['the app is down', { appAnswers: false }, V.StackDown],
    [
      'the app is down on the first failure',
      { appAnswers: false, record: record({ repeats: 1 }) },
      V.StackDown,
    ],
    ['Docker is down', { dockerAnswers: false }, V.StackDown],
    [
      'repaired for this fingerprint',
      { ledger: ledger({ fingerprints: ['fp'] }) },
      V.AlreadyRepaired,
    ],
    [
      'another repair in the last day',
      { ledger: ledger({ lastStartAt: '2026-12-08T09:00:00.000Z' }) },
      V.CoolingDown,
    ],
    [
      'a repair for another fingerprint a week ago',
      { ledger: ledger({ fingerprints: ['other'] }) },
      V.Start,
    ],
  ];
  for (const [name, over, want] of table)
    expect(signInRepairVerdict({ ...ready, ...over }), name).toBe(want);
});

// Value: protects=the same fault counts as one failure across checks; fails_when=a timestamp, a
// container id or a port splits one failure into many, or two faults merge; why_new=core: a pure
// parser that decides when 10db acts alone; no_claim=real command output looks like these samples.
it('fingerprints the same failure alike and another failure apart', () => {
  const tail = (when: string, id: string): string =>
    `${when} error: No container amps-web-${id} on 127.0.0.1:3000\nmake: *** [dev-login] Error 1 (took 2.4s)`;
  const base = { problem: 'The dev login command failed (exit 1)', exitCode: 1 };
  const a = signInFingerprint({ ...base, tail: tail('2026-12-08T09:15:02.123Z', 'a3f9c2d41b7e') });
  const b = signInFingerprint({ ...base, tail: tail('2026-12-08T09:30:44.900Z', '09be77c1aa52') });
  expect(a).toBe(b);
  expect(
    signInFingerprint({ ...base, exitCode: 2, tail: tail('2026-12-08T09:15:02Z', 'a3f9c2d41b7e') }),
  ).not.toBe(a);
  const sha = (id: string): string =>
    signInFingerprint({
      ...base,
      tail: `worker pid ${id.slice(0, 5)} ${id} 4be1c9f0-aaaa-4bbb-8ccc-d1e2f3a4b5c6`,
    });
  expect(sha('48213a91c2e')).toBe(sha('77102b4d8f1'));
  // Process ids, UUIDs and short commit ids differ between runs of one fault too.
  const noisy = (pid: string, sha: string, uuid: string): string =>
    signInFingerprint({ ...base, tail: `worker pid ${pid} at ${sha}\nrequest ${uuid} failed` });
  expect(noisy('48213', 'a91c2e7', '4be1c9f0-aaaa-4bbb-8ccc-d1e2f3a4b5c6')).toBe(
    noisy('77102', '0d4f81b', '9a0b1c2d-1111-4222-8333-a4b5c6d7e8f9'),
  );
  expect(
    signInFingerprint({
      ...base,
      tail: 'error: relation "users" does not exist\nmake: *** [dev-login] Error 1',
    }),
  ).not.toBe(a);
  // A status in brackets names the fault; a process id in brackets does not.
  const bracket = (n: string): string =>
    signInFingerprint({ ...base, tail: `web[${n}]: request failed` });
  expect(bracket('401')).not.toBe(bracket('500'));
  expect(bracket('48213')).toBe(bracket('77102'));
});

// Value: protects=the card names the cool-down's end as a time of day; fails_when=it prints an ISO
// string; why_new=escaped bug: the card showed a raw ISO time; no_claim=the builder's locale or zone.
it('says when the cool-down ends as a local time', () => {
  const lastStartAt = new Date(2026, 11, 8, 14, 40).toISOString();
  expect(
    signInRepairLine({
      verdict: V.CoolingDown,
      ledger: ledger({ lastStartAt }),
      ruleAsking: false,
    }),
  ).toMatch(/starts no other until 2:40\sPM\.$/u);
});
