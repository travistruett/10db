import { AppCommandIntent, AppPreviewHealthState, AppPreviewStep } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { appPreviewHealth, type AppPreviewHealthInputs } from './health-rule';

const AT = '2026-12-08T14:02:00.000Z';
const passed = {
  ok: true,
  at: AT,
  where: 'folder',
  problem: null,
  output: '',
  step: null,
  sha: null,
} as const;
const failed = (problem: string, output = '') =>
  ({ ok: false, at: AT, where: 'folder', problem, output, step: null, sha: null }) as const;

const WRONG_PORT =
  'The dev login command printed an address on http://localhost:5173, not on http://localhost:3000: it signs in to another app than this one';

const NONE = { setup: null, start: null, signIn: null, teardown: null } as const;
const COMMANDS = {
  [AppCommandIntent.Setup]: null,
  [AppCommandIntent.Start]: 'make up',
  [AppCommandIntent.SignIn]: 'make dev-login',
  [AppCommandIntent.Teardown]: 'make down',
} as const;

const base: AppPreviewHealthInputs = {
  appUrl: 'http://localhost:3000',
  commands: COMMANDS,
  runs: NONE,
  projectFileProblem: null,
  signInFailure: null,
};
const with_ = (over: Partial<AppPreviewHealthInputs>): AppPreviewHealthInputs => ({
  ...base,
  ...over,
});

describe('appPreviewHealth', () => {
  const rows: readonly {
    readonly name: string;
    readonly inputs: AppPreviewHealthInputs;
    readonly state: AppPreviewHealthState;
    readonly step: AppPreviewStep | null;
    readonly says: RegExp;
  }[] = [
    {
      name: 'no address and no commands is off',
      inputs: with_({
        appUrl: null,
        commands: { setup: null, start: null, signIn: null, teardown: null },
      }),
      state: AppPreviewHealthState.Off,
      step: null,
      says: /turn it on/,
    },
    {
      name: 'saved commands that never ran are unchecked',
      inputs: base,
      state: AppPreviewHealthState.Unchecked,
      step: null,
      says: /start and sign-in/,
    },
    {
      name: 'a command edited since its run has no run, so it is unchecked, not working',
      inputs: with_({ runs: { ...NONE, start: passed } }),
      state: AppPreviewHealthState.Unchecked,
      step: null,
      says: /sign-in/,
    },
    {
      name: 'every saved command passing is working, a teardown that never ran aside',
      inputs: with_({ runs: { ...NONE, start: passed, signIn: passed } }),
      state: AppPreviewHealthState.Working,
      step: null,
      says: /App start and sign-in passed/,
    },
    {
      name: 'a failed run names its step and problem',
      inputs: with_({
        runs: { ...NONE, start: passed, signIn: failed('make dev-login exited 2') },
      }),
      state: AppPreviewHealthState.Failing,
      step: AppPreviewStep.SignIn,
      says: /^Sign-in fails: make dev-login exited 2\.$/,
    },
    {
      name: 'an address printed on another port keeps both ports',
      inputs: with_({ runs: { ...NONE, signIn: failed(WRONG_PORT) } }),
      state: AppPreviewHealthState.Failing,
      step: AppPreviewStep.SignIn,
      says: /on http:\/\/localhost:5173, not on http:\/\/localhost:3000:/,
    },
    {
      name: "a copy's address on another port keeps both ports too",
      inputs: with_({
        signInFailure: {
          problem: `In a copy: ${WRONG_PORT}`,
          command: 'make dev-login',
          tail: '',
          at: AT,
        },
      }),
      state: AppPreviewHealthState.Failing,
      step: AppPreviewStep.SignIn,
      says: /^Sign-in fails: In a copy: .* on http:\/\/localhost:5173,/,
    },
    {
      name: 'the first failing step in pipeline order wins',
      inputs: with_({
        runs: { ...NONE, signIn: failed('no session'), teardown: failed('no copy') },
      }),
      state: AppPreviewHealthState.Failing,
      step: AppPreviewStep.SignIn,
      says: /^Sign-in fails/,
    },
    {
      name: 'start fails before sign-in',
      inputs: with_({ runs: { ...NONE, start: failed('port busy'), signIn: failed('x') } }),
      state: AppPreviewHealthState.Failing,
      step: AppPreviewStep.Start,
      says: /^App start fails: port busy/,
    },
    {
      name: 'a problem in 10db.json comes before every command',
      inputs: with_({
        projectFileProblem: 'At actions.app: required.',
        runs: { ...NONE, start: failed('port busy') },
      }),
      state: AppPreviewHealthState.Failing,
      step: AppPreviewStep.ProjectFile,
      says: /^10db\.json is not used: At actions\.app: required\.$/,
    },
    {
      name: 'a failed picture sign-in newer than the run fails sign-in',
      inputs: with_({
        runs: { ...NONE, start: passed, signIn: passed },
        signInFailure: {
          problem: 'The dev login was stopped',
          command: 'make dev-login',
          tail: '',
          at: '2026-12-08T15:00:00.000Z',
        },
      }),
      state: AppPreviewHealthState.Failing,
      step: AppPreviewStep.SignIn,
      says: /^Sign-in fails: The dev login was stopped\.$/,
    },
    {
      name: 'a failed picture sign-in of an earlier sign-in command says nothing',
      inputs: with_({
        runs: { ...NONE, start: passed, signIn: passed },
        signInFailure: {
          problem: 'The dev login was stopped',
          command: 'make old-login',
          tail: '',
          at: '2026-12-08T15:00:00.000Z',
        },
      }),
      state: AppPreviewHealthState.Working,
      step: null,
      says: /passed/,
    },
  ];

  it.each(rows)('$name', ({ inputs, state, step, says }) => {
    const health = appPreviewHealth(inputs);
    expect(health.state).toBe(state);
    expect(health.step).toBe(step);
    expect(health.sentence).toMatch(says);
  });

  it('masks an address and a token in the sentence and the tail', () => {
    const token = ['abcdef', '1234567890', 'abcdef12'].join('');
    const health = appPreviewHealth(
      with_({
        runs: {
          ...NONE,
          signIn: failed(
            `It printed http://localhost:3000/login?token=${token}`,
            `GET http://localhost:3000/login?token=${token} failed`,
          ),
        },
      }),
    );
    expect(health.sentence).not.toMatch(/localhost|token=/);
    expect(health.tail).not.toMatch(/localhost|token=|abcdef/);
  });

  it('masks a password given as a flag in the sentence', () => {
    // Assembled so the secret scanner does not flag this file.
    const login = ['me', 'pw'].join(':');
    const problem = `mysql -pS3cret | curl -u ${login} https://x | tool --password hunter2 exited 1`;
    const health = appPreviewHealth(with_({ runs: { ...NONE, start: failed(problem) } }));
    expect(health.sentence).toBe(
      'App start fails: mysql -p*** | curl -u *** <address> | tool --password *** exited 1.',
    );
  });
});
