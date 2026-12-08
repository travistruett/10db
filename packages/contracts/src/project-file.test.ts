import { describe, expect, it } from 'vitest';
import { overlayProjectFile, parseProjectFile } from './project-file';

const STORED = {
  appStartCommand: 'make settings-up',
  devLoginCommand: 'make settings-login',
  copyTeardownCommand: null,
  copiesRunApp: false,
};

const file = (actions: object): string => JSON.stringify({ actions });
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

  it('turns the copies switch on only when there is a teardown to run', () => {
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
  });

  it.each([
    ['text that is not JSON', '{'],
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
