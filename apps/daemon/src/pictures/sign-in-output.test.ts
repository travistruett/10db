import { describe, expect, it } from 'vitest';
import { laneSignInProblem, loginOutputTail, maskedProse } from './sign-in-output';

describe('loginOutputTail', () => {
  it('masks sign-in addresses, queries, credentials and bare tokens, and keeps the error text', () => {
    const out = loginOutputTail(
      [
        'creating frontend-e2e user',
        'Error: user insert failed',
        'open http://localhost:5173/auth/dev?token=abc123',
        '/auth/dev?session=zzz',
        'password = hunter2',
        'sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
        'aGVsbG8gd29ybGQgdGhpcyBpcyBhIHNlc3Npb24',
      ].join('\n'),
    );
    expect(out).toContain('Error: user insert failed');
    expect(out).not.toMatch(/abc123|zzz|hunter2|localhost|sk-ant|aGVsbG8/);
  });

  it("masks an agent's sentence as prose: a question, a long name and its whole length are kept", () => {
    const long = `${'The app signs in through a provider. '.repeat(20)}End`;
    expect(maskedProse('Do you want a dev-only login route?')).toBe(
      'Do you want a dev-only login route?',
    );
    expect(maskedProse('See authentication_controller_test and "is it /dev?"')).toBe(
      'See authentication_controller_test and "is it /dev?"',
    );
    expect(maskedProse(long)).toBe(long);
    // The health line keeps a .localhost sentence's port but not a token in its name, however often masked.
    const named = maskedProse(
      'The dev login command printed no address on http://a1b2c3d4e5f6a7b8c9d0e1f2.localhost:3000',
    );
    expect(named).toBe('The dev login command printed no address on http://***.localhost:3000');
    expect(maskedProse(named)).toBe(named);
    const out = maskedProse(
      'It uses /auth/dev?token=abc123 on http://localhost:5173/x with password = hunter2 and aGVsbG8gd29ybGQgdGhpcyBpcyBhIHNlc3Npb24x9',
    );
    expect(out).not.toMatch(/abc123|localhost|hunter2|aGVsbG8/);
  });

  it.each([
    ['mysql -pS3cret mydb', 'mysql -p*** mydb'],
    [['curl -u ', 'me:pw https://x'].join(''), 'curl -u *** <address>'],
    ['tool --password hunter2 --port 3000', 'tool --password *** --port 3000'],
    ["tool --password 'two words' run", 'tool --password *** run'],
    ['tool -p 3000', 'tool -p 3000'],
    ['curl -u me', 'curl -u me'],
  ])('masks only the value of a flag that holds a password: %s', (text, masked) => {
    expect(maskedProse(text)).toBe(masked);
  });

  it('keeps only the last lines', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${String(i)}`).join('\n');
    const out = loginOutputTail(lines).split('\n');
    expect(out).toHaveLength(12);
    expect(out.at(-1)).toBe('line 29');
  });
});

describe('laneSignInProblem', () => {
  const DEFAULT = 'The dev login did not sign in';
  it.each<[string, string, string]>([
    [
      'a start failure with the command output',
      'The app did not start: the command exited 1\nTOKEN=abc123 listening on http://localhost:8800/?t=zz',
      'The app did not start',
    ],
    [
      'the docker sentence',
      'The dev login needs Docker: turn on Allow Docker in Settings › Sandbox',
      'The dev login needs Docker: turn on Allow Docker in Settings › Sandbox',
    ],
    [
      'a timeout',
      'The dev login command did not finish in 60 seconds',
      'The dev login command did not finish in 60 seconds',
    ],
    ['stopped', 'The dev login was stopped', 'The dev login was stopped'],
    [
      'an exit code',
      'The dev login command failed (exit 2)',
      'The dev login command failed (exit 2)',
    ],
    [
      'no address printed',
      'The dev login command printed no address on http://localhost:8800',
      'The dev login command printed no address on http://localhost:8800',
    ],
    [
      'a browser failure',
      'The browser could not sign in at the address the dev login printed',
      'The browser could not sign in at the address the dev login printed',
    ],
    [
      'a browser failure with its reason',
      'The browser could not sign in at the address the dev login printed: the app answered 500',
      'The browser could not sign in at the address the dev login printed: the app answered 500',
    ],
    [
      'a browser failure with a reason that is not one of 10db’s',
      'The browser could not sign in at the address the dev login printed: http://localhost:8800/x?t=1',
      DEFAULT,
    ],
    [
      'no session kept',
      'The kept sign-in holds no session for this app',
      'The kept sign-in holds no session for this app',
    ],
    ['no app address', 'The project has no app address', 'The project has no app address'],
    [
      'the daemon address',
      "That is 10db's own address: an app address names your dev server's port",
      "That is 10db's own address: an app address names your dev server's port",
    ],
    [
      'an address that is not loopback',
      'The dev login command printed no address on http://evil.example/x?t=1',
      DEFAULT,
    ],
    [
      'a passing sentence with a second line',
      'The dev login was stopped\nhttp://localhost:8800/auth?token=zz',
      DEFAULT,
    ],
    ['unknown text', 'something else entirely', DEFAULT],
    [
      'a name under .localhost, which keeps both ports',
      'The dev login command printed an address on http://app.localhost:5173, not on http://app.localhost:3000: it signs in to another app than this one',
      'The dev login command printed an address on http://app.localhost:5173, not on http://app.localhost:3000: it signs in to another app than this one',
    ],
    [
      'a token-like name under .localhost, masked with its port kept',
      'The dev login command printed no address on http://a1b2c3d4e5f6a7b8c9d0e1f2.app.localhost:3000',
      'The dev login command printed no address on http://***.app.localhost:3000',
    ],
    [
      'a name that only ends like localhost',
      'The dev login command printed no address on http://evil-localhost:8800',
      DEFAULT,
    ],
    [
      "a copy's failure, which keeps where it was",
      'In a copy: The dev login command failed (exit 2)',
      'In a copy: The dev login command failed (exit 2)',
    ],
    [
      "a copy's unknown text",
      'In a copy: http://localhost:8800/auth?token=zz',
      `In a copy: ${DEFAULT}`,
    ],
  ])('%s', (_name, problem, expected) => {
    expect(laneSignInProblem(problem)).toBe(expected);
  });
});
