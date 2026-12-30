import { parseProjectFile } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { conventionalCommands, projectFileFor } from './command-conventions';

const none = { appStartCommand: null, devLoginCommand: null, copyTeardownCommand: null };

describe('conventionalCommands', () => {
  it.each([
    {
      what: 'the three make targets',
      files: {
        makefile: 'up:\n\tdocker compose up -d\ndev-login:\n\t./login\ncopy-teardown:\n\t./down\n',
        packageJson: null,
        lockfiles: [],
      },
      found: {
        appStartCommand: 'make up',
        devLoginCommand: 'make dev-login',
        copyTeardownCommand: 'make copy-teardown',
      },
    },
    {
      what: "package scripts, run through the lockfile's manager, never `pnpm up`",
      files: {
        makefile: null,
        packageJson: { scripts: { up: 'a', 'dev:login': 'b', 'copy:teardown': 'c' } },
        lockfiles: ['pnpm-lock.yaml'],
      },
      found: {
        appStartCommand: 'pnpm run up',
        devLoginCommand: 'pnpm run dev:login',
        copyTeardownCommand: 'pnpm run copy:teardown',
      },
    },
    {
      what: 'a make target before a package script, intent by intent',
      files: {
        makefile: 'dev-up:\n\t./up\n',
        packageJson: { scripts: { up: 'a', 'dev-login': 'b' } },
        lockfiles: ['yarn.lock'],
      },
      found: {
        appStartCommand: 'make dev-up',
        devLoginCommand: 'yarn run dev-login',
        copyTeardownCommand: null,
      },
    },
    {
      what: 'nothing from down, dev or start, which are no teardown and no command that returns',
      files: {
        makefile: 'down:\n\t./down\ndev:\n\t./dev\nstart:\n\t./start\n',
        packageJson: { scripts: { down: 'a', dev: 'b', start: 'c' } },
        lockfiles: [],
      },
      found: none,
    },
    {
      what: 'nothing from a target with no recipe or a package file that is not one',
      files: { makefile: '.PHONY: up dev-login\n', packageJson: 'up', lockfiles: [] },
      found: none,
    },
  ])('finds $what', ({ files, found }) => {
    expect(conventionalCommands(files)).toEqual(found);
  });
});

describe('projectFileFor', () => {
  it('names each command found as its action, in a file 10db reads back whole', () => {
    const text = projectFileFor({
      ...none,
      appStartCommand: 'make up',
      copyTeardownCommand: 'make copy-teardown',
    });
    expect(text).not.toBeNull();
    expect(parseProjectFile(text ?? '')).toEqual({
      actions: {
        app: { name: 'Start the app', command: 'make up' },
        teardown: { name: 'Remove the copy', command: 'make copy-teardown' },
      },
      copy: null,
      problem: null,
      from: 'base',
      proposal: null,
      provedAt: null,
    });
  });

  it('proposes nothing when no command was found', () => {
    expect(projectFileFor(none)).toBeNull();
  });
});
