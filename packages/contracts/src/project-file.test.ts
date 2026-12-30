import { describe, expect, it } from 'vitest';
import { overlayProjectFile, parseProjectFile } from './project-file';

const STORED = {
  appStartCommand: 'make settings-up',
  devLoginCommand: 'make settings-login',
  copyTeardownCommand: null,
  copiesRunApp: false,
};

const file = (actions: object, copy?: object): string => JSON.stringify({ actions, copy });

const PILOT = {
  compose: {
    files: ['amps/frontend/e2e/compose.copy.yml'],
    envFile: '.env.example',
    web: { service: 'proxy', port: 80 },
    health: ['/api/health/', '/health'],
  },
  prepare: { name: 'Prepare', command: 'python3 amps/tendb_copy.py migrate' },
  signIn: { name: 'Sign in', service: 'backend', command: 'python manage.py dev_login' },
  teardown: { name: 'Drop the copy databases', command: 'make copy-teardown' },
};
const withCompose = (compose: object): object => ({
  ...PILOT,
  compose: { ...PILOT.compose, ...compose },
});
const action = (command: string): object => ({ name: 'An action', command });

describe('10db.json', () => {
  it('wins per action, and an action it leaves out comes from Settings', () => {
    // An editor's `$schema` line beside the actions is allowed.
    const snapshot = parseProjectFile(
      JSON.stringify({ $schema: './10db.schema.json', actions: { app: action('make up') } }),
    );
    expect(snapshot.problem).toBeNull();
    expect(overlayProjectFile(STORED, snapshot)).toEqual({ ...STORED, appStartCommand: 'make up' });
  });

  it('turns the copies switch on only with a teardown to run, or a proof that a copy leaves nothing', () => {
    const withTeardown = parseProjectFile(
      file({ app: action('make up'), teardown: action('make down') }),
    );
    expect(overlayProjectFile(STORED, withTeardown)).toMatchObject({
      copyTeardownCommand: 'make down',
      copiesRunApp: true,
    });
    const appOnly = parseProjectFile(file({ app: action('make up') }));
    expect(overlayProjectFile(STORED, appOnly).copiesRunApp).toBe(false);
    expect(overlayProjectFile({ ...STORED, copiesRunApp: true }, appOnly).copiesRunApp).toBe(true);
    const provedAt = '2026-12-08T10:05:00.000Z';
    expect(overlayProjectFile(STORED, { ...appOnly, provedAt }).copiesRunApp).toBe(true);
    // A proof of a file that names no app proves no app to run.
    const loginOnly = parseProjectFile(file({ signIn: action('make login') }));
    expect(overlayProjectFile(STORED, { ...loginOnly, provedAt }).copiesRunApp).toBe(false);
  });

  it('reads a copy profile, which turns copies on and supplies their teardown', () => {
    const snapshot = parseProjectFile(file({}, PILOT));
    expect(snapshot.problem).toBeNull();
    expect(snapshot.copy).toMatchObject({ compose: { web: { service: 'proxy', port: 80 } } });
    expect(overlayProjectFile(STORED, snapshot)).toMatchObject({
      copyTeardownCommand: 'make copy-teardown',
      copiesRunApp: true,
    });
  });

  it.each([
    ['text that is not JSON', '{'],
    ['an absolute compose file', file({}, withCompose({ files: ['/etc/compose.yml'] }))],
    ['a compose file above the folder', file({}, withCompose({ files: ['../compose.yml'] }))],
    ['a compose file with a quote or $', file({}, withCompose({ files: ['a$HOME.yml'] }))],
    ['a health path to another host', file({}, withCompose({ health: ['//evil.example/x'] }))],
    ['a health path with a backslash', file({}, withCompose({ health: ['/\\evil.example/x'] }))],
    ['a profile with no web service', file({}, withCompose({ web: undefined }))],
    ['a profile with no teardown', file({}, { ...PILOT, teardown: undefined })],
    ['an action it does not know', file({ deploy: action('make deploy') })],
    ['a blank command', file({ app: action('  ') })],
    [
      'one address every copy would share',
      file({ app: { ...action('x'), url: 'http://localhost:3000' } }),
    ],
    [
      'an address off this Mac',
      file({ app: { ...action('x'), url: 'http://example.com:${PORT}' } }),
    ],
  ])('says what is wrong with %s and leaves Settings in charge', (_, text) => {
    const snapshot = parseProjectFile(text);
    expect(snapshot.problem).toEqual(expect.any(String));
    expect(overlayProjectFile(STORED, snapshot)).toEqual(STORED);
  });
});
